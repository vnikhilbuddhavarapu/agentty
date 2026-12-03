import type { AgentDefinition, LaunchContext } from "../../agents/types";
import {
  parseClientMessage,
  type ServerMessage,
  type StepId,
} from "../../shared/protocol";
import type { SessionKind, SnapshotRecord } from "../../shared/api";
import type { InstanceType } from "../../shared/settings";
import type { ContainerPort, TerminalSocket } from "./ports";
import {
  applyTmuxTweaks,
  exitFile,
  readExitCode,
  run,
  sessionExists,
  setSessionMeta,
} from "./sessions";

/**
 * Backstop only: the sandbox's own idle alarm snapshots and stops it after
 * IDLE_STOP_MS. This platform timeout stops it without a snapshot.
 */
export const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000;
const PROBE_ATTEMPTS = 20;
const PROBE_RETRY_MS = 500;
const START_ATTEMPTS = 3;
const START_RETRY_MS = 1000;

const delay = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** The Containers CA that re-signs intercepted HTTPS (outbound-traffic docs). */
const CA_PATH = "/etc/cloudflare/certs/cloudflare-containers-ca.crt";
// The CA alone replaces the trust store; correct because every HTTPS request is intercepted.
const TRUST_ENV = {
  NODE_EXTRA_CA_CERTS: CA_PATH,
  SSL_CERT_FILE: CA_PATH,
  CURL_CA_BUNDLE: CA_PATH,
  GIT_SSL_CAINFO: CA_PATH,
};

const TERMINAL_ENV = {
  TERM: "xterm-256color",
  COLORTERM: "truecolor",
  LANG: "C.UTF-8",
};

// Deployed containers have "/" owned by another uid; tools such as Claude Code
// need a private runtime directory instead (they refuse an unsafe one).
const RUNTIME_DIR = "/tmp/xdg-runtime";

// Writes $2 to $1 unless it exists, so the agent's own later edits survive.
// Writes $2 to $1 every time (generated config the agent doesn't edit).
const WRITE_ALWAYS = 'mkdir -p "$(dirname "$1")" && printf %s "$2" > "$1"';

const WRITE_IF_MISSING =
  'mkdir -p "$(dirname "$1")" && { [ -e "$1" ] || printf %s "$2" > "$1"; }';

export interface TerminalRequest {
  agent: AgentDefinition;
  launch: LaunchContext;
  session: string;
  /** Used only when the session is created: the agent, or a plain shell. */
  kind: SessionKind;
  /** Instance type for a newly started container. */
  instance: InstanceType;
  cols: number;
  rows: number;
}

export interface SandboxDeps {
  container: ContainerPort;
  socket: TerminalSocket;
  /** Outbound entrypoint bound to this sandbox's owner (see Outbound.ts). */
  outbound: Fetcher;
  /** Serializes disk-touching operations. */
  exclusive: <T>(operation: () => Promise<T>) => Promise<T>;
  /** Called after this connect started a new container (restored from a snapshot or not). */
  onStarted: (restored: SnapshotRecord | null, restoreError?: string) => void;
  /** The snapshot to restore when starting a new container, if any. */
  restorePoint: (image: string) => SnapshotRecord | null;
  /** The model each tmux session was started with, kept in Durable Object storage. */
  sessionModels: {
    get(session: string): string | undefined;
    set(session: string, model: string): void;
  };
}

class StepError extends Error {
  constructor(
    readonly step: StepId,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Runs the start sequence, streaming a status message per step, then
 * bridges the socket to a tmux client attached to a pseudo-terminal.
 */
export async function runTerminal(
  deps: SandboxDeps,
  request: TerminalRequest,
): Promise<void> {
  const { container, socket } = deps;
  const send = (message: ServerMessage) => {
    socket.send(JSON.stringify(message));
  };
  let current: StepId = "identity";
  const step = async (id: StepId, work?: () => Promise<void>) => {
    current = id;
    send({ type: "status", step: id, state: "active" });
    await work?.();
    send({ type: "status", step: id, state: "done" });
  };

  try {
    // The Worker verified the caller before routing here.
    await step("identity");
    let freshContainer = false;
    await step("start", async () => {
      const started = await startContainer(container, request, deps);
      // A restored container has the agent's history, so the agent resumes.
      freshContainer = started.fresh && started.restored === null;
      if (started.fresh) deps.onStarted(started.restored, started.restoreError);
    });
    // Intercepts end with the container and a restarted Durable Object must
    // register them again, so this runs on every connect.
    await step("network", async () => {
      await container.interceptAllOutboundHttp(deps.outbound);
      await container.interceptOutboundHttps("*", deps.outbound);
    });
    await step("configure", () =>
      deps.exclusive(() => writeSetupFiles(container, request)),
    );

    let tmux: ExecProcess | undefined;
    const abort = new AbortController();
    await step("launch", async () => {
      await ensureSession(container, deps, request, freshContainer);
      tmux = await container.exec(
        ["tmux", "attach-session", "-t", `=${request.session}`],
        {
          pty: { cols: request.cols, rows: request.rows },
          env: TERMINAL_ENV,
          cwd: "/workspace",
          signal: abort.signal,
        },
      );
    });
    if (!tmux?.stdin || !tmux.stdout) {
      throw new StepError("launch", "no_pty", "Terminal did not open");
    }

    send({ type: "ready", session: request.session });
    bridge(socket, tmux, abort, send, () => describeExit(container, request));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const code = error instanceof StepError ? error.code : "start_failed";
    send({ type: "status", step: current, state: "error", detail: message });
    send({ type: "error", code, message, retryable: true });
    socket.close(1011, "Sandbox failed to start");
  }
}

/**
 * Starts the container if needed and waits until it accepts commands.
 * Returns true when this call started a new container.
 */
interface Started {
  fresh: boolean;
  restored: SnapshotRecord | null;
  /** Why the offered snapshot wasn't used (fell back to a clean start). */
  restoreError?: string;
}

/**
 * Starts the container if needed (from the latest usable snapshot when there
 * is one) and waits until it accepts commands.
 */
async function startContainer(
  container: ContainerPort,
  { agent, instance }: Pick<TerminalRequest, "agent" | "instance">,
  deps: Pick<SandboxDeps, "restorePoint">,
  attempt = 1,
  skipRestore = false,
): Promise<Started> {
  if (container.running) {
    await waitUntilReady(container);
    return { fresh: false, restored: null };
  }
  const image = container.images[agent.image];
  if (!image) {
    throw new StepError(
      "start",
      "unknown_image",
      `No container image named "${agent.image}"`,
    );
  }
  const snapshot = skipRestore ? null : deps.restorePoint(image);
  container.start({
    ...(snapshot ? { containerSnapshot: { id: snapshot.id } } : { image }),
    instance,
    enableInternet: false,
  });
  try {
    await waitUntilReady(container);
    return { fresh: true, restored: snapshot };
  } catch (error) {
    const retryable =
      error instanceof StepError &&
      (error.code === "start_failed" || error.code === "exited");
    if (!retryable) throw error;
    // A new container that fails to come up (seen in local dev while Docker
    // creates it) usually starts on the next try, from a snapshot or not.
    if (attempt < START_ATTEMPTS) {
      await delay(START_RETRY_MS * attempt);
      return startContainer(
        container,
        { agent, instance },
        deps,
        attempt + 1,
        skipRestore,
      );
    }
    // A snapshot that still won't start (expired or broken): start clean instead.
    if (snapshot) {
      const clean = await startContainer(
        container,
        { agent, instance },
        deps,
        1,
        true,
      );
      return { ...clean, restoreError: error.message };
    }
    throw error;
  }
}

async function waitUntilReady(container: ContainerPort): Promise<void> {
  await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);
  // start() returns before the container is ready and reports later failures
  // only through monitor(), so race the readiness probe against it.
  const stopped = container.monitor().then(
    () => {
      throw new StepError("start", "exited", "Sandbox stopped while starting");
    },
    (error: unknown) => {
      throw new StepError(
        "start",
        "start_failed",
        `Sandbox failed to start: ${error instanceof Error ? error.message : String(error)}`,
      );
    },
  );
  stopped.catch(() => {});
  // Local dev can reject exec() while Docker is still creating the container
  // ("not running"), so retry briefly; monitor() reports a real failure.
  const probe = async (attempt = 1): Promise<number> => {
    try {
      return await run(container, ["true"]);
    } catch (error) {
      if (attempt >= PROBE_ATTEMPTS) throw error;
      await delay(PROBE_RETRY_MS);
      return probe(attempt + 1);
    }
  };
  if ((await Promise.race([probe(), stopped])) !== 0) {
    throw new StepError("start", "not_ready", "Sandbox did not become ready");
  }
}

async function writeSetupFiles(
  container: ContainerPort,
  { agent, launch }: TerminalRequest,
): Promise<void> {
  const results = await Promise.all(
    agent.setupFiles(launch).map(async (file) => {
      const code = await run(container, [
        "sh",
        "-c",
        file.overwrite ? WRITE_ALWAYS : WRITE_IF_MISSING,
        "write",
        file.path,
        file.content,
      ]);
      return { path: file.path, code };
    }),
  );
  const failed = results.find((r) => r.code !== 0);
  if (failed) {
    throw new StepError(
      "configure",
      "setup_failed",
      `Could not write ${failed.path}`,
    );
  }
}

/**
 * Creates the tmux session unless it exists. An agent session running another
 * model is ended first, so the agent restarts on the chosen one.
 */
async function ensureSession(
  container: ContainerPort,
  deps: SandboxDeps,
  request: TerminalRequest,
  freshContainer: boolean,
): Promise<void> {
  const { agent, session, kind, launch } = request;
  let resume = !freshContainer;
  if (await sessionExists(container, session)) {
    const previous = deps.sessionModels.get(session);
    if (
      kind !== "agent" ||
      previous === undefined ||
      previous === launch.model
    ) {
      return;
    }
    await run(container, ["tmux", "kill-session", "-t", `=${session}`]);
    resume = agent.resumeAppliesModel;
  }
  if (kind === "agent") deps.sessionModels.set(session, launch.model);
  await run(container, ["rm", "-f", exitFile(session)]);
  await run(container, ["mkdir", "-p", "-m", "0700", RUNTIME_DIR]);
  if ((await run(container, createSessionCommand(request, resume))) !== 0) {
    throw new StepError(
      "launch",
      "session_failed",
      "Could not create the terminal session",
    );
  }
  await setSessionMeta(container, session, {
    kind,
    label: kind === "agent" ? agent.displayName : "Shell",
  });
  await applyTmuxTweaks(container);
}

/** A detached tmux session running the agent (or a login shell). */
export function createSessionCommand(
  { agent, launch, session, kind, cols, rows }: TerminalRequest,
  resume: boolean,
): string[] {
  const env = {
    ...TERMINAL_ENV,
    ...TRUST_ENV,
    XDG_RUNTIME_DIR: RUNTIME_DIR,
    ...agent.env(launch),
  };
  const agentCommand = resume
    ? agent.resumeCommand(launch)
    : agent.launchCommand(launch);
  return [
    "tmux",
    "new-session",
    "-d",
    "-s",
    session,
    "-x",
    String(cols),
    "-y",
    String(rows),
    "-c",
    "/workspace",
    ...Object.entries(env).flatMap(([key, value]) => ["-e", `${key}=${value}`]),
    ...(kind === "shell"
      ? ["bash", "-l"]
      : // Record the agent's exit code for the "Agent exited" message.
        [
          "sh",
          "-c",
          `"$@"; echo $? > ${exitFile(session)}`,
          "agent",
          ...agentCommand,
        ]),
  ];
}

/** After the tmux client ends: still running means the user detached. */
async function describeExit(
  container: ContainerPort,
  { session, kind }: TerminalRequest,
): Promise<ServerMessage> {
  if (await sessionExists(container, session)) {
    return { type: "exit", code: null, reason: "detached" };
  }
  const code = kind === "agent" ? await readExitCode(container, session) : null;
  return { type: "exit", code, reason: "exited" };
}

function bridge(
  socket: TerminalSocket,
  tmux: ExecProcess,
  abort: AbortController,
  send: (message: ServerMessage) => void,
  describe: () => Promise<ServerMessage>,
): void {
  const stdin = tmux.stdin?.getWriter();
  const stdout = tmux.stdout;
  if (!stdin || !stdout) return;

  let exited = false;
  const markExited = () => {
    exited = true;
  };
  tmux.exitCode.then(markExited, markExited);

  // Listeners must never throw: an exception closes the socket without running
  // the close listener, which would leave the tmux client running.
  socket.onMessage((data) => {
    if (typeof data !== "string") {
      stdin.write(new Uint8Array(data)).catch(() => {});
      return;
    }
    const message = parseClientMessage(data);
    if (message?.type === "resize") {
      try {
        tmux.resize(message.cols, message.rows);
      } catch {
        // The process may have exited; ignore.
      }
    } else if (message?.type === "ping") {
      send({ type: "pong" });
    }
  });

  // Closing the browser detaches the tmux client; the session keeps running.
  socket.onClose(() => {
    if (!exited) abort.abort();
  });

  const forward = async () => {
    for await (const chunk of stdout) {
      const bytes: unknown = chunk;
      if (bytes instanceof Uint8Array) socket.send(bytes);
    }
    await tmux.exitCode;
    const message = await describe();
    send(message);
    socket.close(1000, "Terminal closed");
  };
  forward().catch(() => {
    socket.close(1011, "Terminal output failed");
  });
}
