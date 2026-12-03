// WebSocket protocol between the browser terminal and the AgentSandbox.
// Binary frames carry raw terminal bytes; text frames carry these JSON messages.

export type StepId = "identity" | "start" | "network" | "configure" | "launch";
export type StepState = "pending" | "active" | "done" | "error";

export interface LaunchStep {
  id: StepId;
  label: string;
}

export function launchSteps(agentName: string): LaunchStep[] {
  return [
    { id: "identity", label: "Verifying identity" },
    { id: "start", label: "Starting sandbox" },
    { id: "network", label: "Securing network" },
    { id: "configure", label: `Configuring ${agentName}` },
    { id: "launch", label: `Launching ${agentName}` },
  ];
}

export type ServerMessage =
  | {
      type: "status";
      step: StepId;
      state: Exclude<StepState, "pending">;
      detail?: string;
    }
  | { type: "ready"; session: string }
  | { type: "error"; code: string; message: string; retryable: boolean }
  /** The tmux client ended: the agent/shell exited, or the user detached. */
  | { type: "exit"; code: number | null; reason: "exited" | "detached" }
  | { type: "pong" };

export type ClientMessage =
  { type: "resize"; cols: number; rows: number } | { type: "ping" };

/** tmux session names cannot contain "." or ":". */
export const SESSION_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

const STEP_IDS = new Set<string>(launchSteps("").map((s) => s.id));

function isStepId(value: unknown): value is StepId {
  return typeof value === "string" && STEP_IDS.has(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isDimension(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) > 0 && Number(value) <= 1000;
}

export function parseClientMessage(text: string): ClientMessage | null {
  const msg = parseJson(text);
  if (!isRecord(msg)) return null;
  if (msg["type"] === "ping") return { type: "ping" };
  if (
    msg["type"] === "resize" &&
    isDimension(msg["cols"]) &&
    isDimension(msg["rows"])
  ) {
    return { type: "resize", cols: msg["cols"], rows: msg["rows"] };
  }
  return null;
}

export function parseServerMessage(text: string): ServerMessage | null {
  const msg = parseJson(text);
  if (!isRecord(msg)) return null;
  switch (msg["type"]) {
    case "status": {
      const { step, state, detail } = msg;
      if (
        isStepId(step) &&
        (state === "active" || state === "done" || state === "error")
      ) {
        return {
          type: "status",
          step,
          state,
          ...(typeof detail === "string" ? { detail } : {}),
        };
      }
      return null;
    }
    case "ready":
      return typeof msg["session"] === "string"
        ? { type: "ready", session: msg["session"] }
        : null;
    case "error":
      return typeof msg["code"] === "string" &&
        typeof msg["message"] === "string"
        ? {
            type: "error",
            code: msg["code"],
            message: msg["message"],
            retryable: msg["retryable"] === true,
          }
        : null;
    case "exit": {
      const { code, reason } = msg;
      return (typeof code === "number" || code === null) &&
        (reason === "exited" || reason === "detached")
        ? { type: "exit", code, reason }
        : null;
    }
    case "pong":
      return { type: "pong" };
    default:
      return null;
  }
}
