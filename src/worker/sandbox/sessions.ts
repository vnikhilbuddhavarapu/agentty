import type { SessionInfo, SessionKind } from "../../shared/api";
import { SESSION_NAME } from "../../shared/protocol";
import type { ContainerPort } from "./ports";

/** Where an agent session's wrapper records the agent's exit code. */
export const exitFile = (session: string) => `/tmp/.sod-exit-${session}`;

/**
 * Runs a command only for its exit code. Output must be discarded: an unread
 * stdout/stderr pipe can keep exitCode from settling (seen with tmux errors).
 */
export async function run(
  container: ContainerPort,
  cmd: string[],
): Promise<number> {
  const proc = await container.exec(cmd, {
    stdout: "ignore",
    stderr: "ignore",
  });
  return proc.exitCode;
}

/** Runs a command and returns its stdout (stderr discarded). */
async function read(
  container: ContainerPort,
  cmd: string[],
): Promise<{ code: number; text: string }> {
  const proc = await container.exec(cmd, { stderr: "ignore" });
  const output = await proc.output();
  return {
    code: output.exitCode,
    text: new TextDecoder().decode(output.stdout),
  };
}

const target = (session: string) => ["-t", `=${session}`];

export async function sessionExists(
  container: ContainerPort,
  session: string,
): Promise<boolean> {
  return (
    (await run(container, ["tmux", "has-session", ...target(session)])) === 0
  );
}

// A printable separator: deployed tmux printed tabs as "_". The free-text label
// goes last so a "|" inside it cannot shift the other fields.
const SEPARATOR = "|";
const FORMAT = [
  "#{session_name}",
  "#{@sod_kind}",
  "#{session_attached}",
  "#{@sod_label}",
].join(SEPARATOR);

export function parseSessions(text: string): SessionInfo[] {
  return text
    .split("\n")
    .map((line) => {
      const [name = "", kind = "", attached = "0", ...label] =
        line.split(SEPARATOR);
      const sessionKind: SessionKind = kind === "shell" ? "shell" : "agent";
      return {
        name,
        kind: sessionKind,
        label: label.join(SEPARATOR) || name,
        attached: Number(attached) || 0,
      };
    })
    .filter((session) => SESSION_NAME.test(session.name));
}

/** The sandbox's tmux sessions; the tab list (survives reloads). */
export async function listSessions(
  container: ContainerPort,
): Promise<SessionInfo[]> {
  if (!container.running) return [];
  const { code, text } = await read(container, [
    "tmux",
    "list-sessions",
    "-F",
    FORMAT,
  ]);
  // No tmux server yet means no sessions.
  return code === 0 ? parseSessions(text) : [];
}

export async function closeSession(
  container: ContainerPort,
  session: string,
): Promise<void> {
  if (!container.running) return;
  await run(container, ["tmux", "kill-session", ...target(session)]);
}

export async function setSessionMeta(
  container: ContainerPort,
  session: string,
  meta: { kind?: SessionKind; label?: string },
): Promise<void> {
  const writes = Object.entries({
    "@sod_kind": meta.kind,
    "@sod_label": meta.label,
  })
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    // set-option rejects the "=" exact-match prefix; tmux tries an exact name first anyway.
    .map(([option, value]) =>
      run(container, ["tmux", "set-option", "-t", session, option, value]),
    );
  await Promise.all(writes);
}

/** How the agent ended, read after the tmux client exits. */
export async function readExitCode(
  container: ContainerPort,
  session: string,
): Promise<number | null> {
  const { code, text } = await read(container, ["cat", exitFile(session)]);
  const value = Number.parseInt(text.trim(), 10);
  return code === 0 && Number.isFinite(value) ? value : null;
}

/**
 * Server-wide tmux tweaks, applied on every session start (no image change):
 * scroll 1 line per wheel tick in copy mode instead of 5, for smoother scrolling.
 */
export async function applyTmuxTweaks(container: ContainerPort): Promise<void> {
  const binds = ["copy-mode", "copy-mode-vi"].flatMap((table) => [
    [
      "tmux",
      "bind-key",
      "-T",
      table,
      "WheelUpPane",
      "send-keys",
      "-X",
      "-N",
      "1",
      "scroll-up",
    ],
    [
      "tmux",
      "bind-key",
      "-T",
      table,
      "WheelDownPane",
      "send-keys",
      "-X",
      "-N",
      "1",
      "scroll-down",
    ],
  ]);
  // Modified keys (e.g. Shift+Enter) reach agents that ask for them (Pi warns without it).
  const options = [["tmux", "set-option", "-s", "extended-keys", "on"]];
  await Promise.all([...binds, ...options].map((cmd) => run(container, cmd)));
}

const MAX_CLIPBOARD = 1024 * 1024;

/**
 * The text tmux last copied: a tmux drag-selection, or an app's OSC 52 copy
 * (tmux keeps those as buffers with set-clipboard on). Empty if none.
 */
export async function readClipboard(container: ContainerPort): Promise<string> {
  if (!container.running) return "";
  const { code, text } = await read(container, ["tmux", "show-buffer"]);
  return code === 0 ? text.slice(0, MAX_CLIPBOARD) : "";
}
