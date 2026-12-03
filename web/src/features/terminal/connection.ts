import {
  parseServerMessage,
  type ClientMessage,
  type ServerMessage,
  type StepId,
  type StepState,
} from "@shared/protocol";
import type { Terminal } from "@xterm/xterm";

export type ConnectionPhase =
  | "connecting"
  | "starting"
  | "ready"
  | "exited"
  | "error"
  | "closed"
  | "reconnecting";

export interface ConnectionState {
  phase: ConnectionPhase;
  steps: Partial<Record<StepId, StepState>>;
  error?: { code: string; message: string; retryable: boolean };
  detail?: string;
  exit?: { code: number | null; reason: "exited" | "detached" };
  closeReason?: string;
  /** Reconnect attempt number while phase is "reconnecting". */
  retry?: number;
}

export const initialConnectionState: ConnectionState = {
  phase: "connecting",
  steps: {},
};

const PING_INTERVAL_MS = 25_000;
/** Warm sandboxes finish several steps in milliseconds; keep each checkmark visible. */
const STEP_MIN_MS = 350;
const READY_HOLD_MS = 500;

export interface TerminalTarget {
  agentId: string;
  session: string;
  /** Applies only when the session is created. */
  kind: "agent" | "shell";
  /** The model picked on the card; a different one restarts the agent. */
  model: string | null;
}

export function terminalUrl(
  location: Pick<Location, "protocol" | "host">,
  { agentId, session, kind, model }: TerminalTarget,
  cols: number,
  rows: number,
): string {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  const query = new URLSearchParams({
    session,
    kind,
    cols: String(cols),
    rows: String(rows),
    ...(model === null ? {} : { model }),
  });
  return `${scheme}//${location.host}/api/agents/${encodeURIComponent(agentId)}/ws?${query.toString()}`;
}

export function reduce(
  state: ConnectionState,
  message: ServerMessage,
): ConnectionState {
  switch (message.type) {
    case "status":
      return {
        ...state,
        phase: "starting",
        steps: { ...state.steps, [message.step]: message.state },
        ...(message.detail === undefined ? {} : { detail: message.detail }),
      };
    case "ready":
      return { ...state, phase: "ready" };
    case "error":
      return { ...state, phase: "error", error: message };
    case "exit":
      return {
        ...state,
        phase: "exited",
        exit: { code: message.code, reason: message.reason },
      };
    case "pong":
      return state;
  }
  return state;
}

/** Reconnect backoff: 1 s, 2 s, 4 s, … capped at 30 s. */
export function reconnectDelay(retry: number): number {
  return Math.min(30_000, 1000 * 2 ** retry);
}

/** Wires one WebSocket to one xterm instance (protocol in src/shared/protocol.ts). */
export class TerminalConnection {
  private socket: WebSocket | null = null;
  private state: ConnectionState = initialConnectionState;
  private readonly disposables: { dispose(): void }[] = [];
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private readonly pending: ServerMessage[] = [];
  private paceTimer: ReturnType<typeof setTimeout> | undefined;
  private lastStepAt = 0;
  private readonly encoder = new TextEncoder();

  constructor(
    private readonly term: Terminal,
    private readonly onState: (state: ConnectionState) => void,
    /** Pace checkmarks only for a cold start; switching tabs should feel instant. */
    private readonly paced = true,
  ) {}

  connect(url: string): void {
    this.onState(this.state);
    const socket = new WebSocket(url);
    socket.binaryType = "arraybuffer";
    this.socket = socket;

    socket.addEventListener("message", (event: MessageEvent) => {
      const data: unknown = event.data;
      if (data instanceof ArrayBuffer) {
        this.term.write(new Uint8Array(data));
      } else if (typeof data === "string") {
        const message = parseServerMessage(data);
        if (message) this.enqueue(message);
      }
    });
    socket.addEventListener("open", () => {
      this.pingTimer = setInterval(() => {
        this.send({ type: "ping" });
      }, PING_INTERVAL_MS);
    });
    socket.addEventListener("close", (event) => {
      clearInterval(this.pingTimer);
      if (this.state.phase === "error" || this.state.phase === "exited") return;
      this.setState({
        ...this.state,
        phase: "closed",
        closeReason: event.reason || "Disconnected",
      });
    });

    this.disposables.push(
      this.term.onData((data) => {
        this.sendInput(this.encoder.encode(data));
      }),
      this.term.onBinary((data) => {
        this.sendInput(Uint8Array.from(data, (c) => c.charCodeAt(0)));
      }),
      this.term.onResize(({ cols, rows }) => {
        this.send({ type: "resize", cols, rows });
      }),
    );
  }

  dispose(): void {
    clearInterval(this.pingTimer);
    clearTimeout(this.paceTimer);
    for (const d of this.disposables.splice(0)) d.dispose();
    this.socket?.close(1000, "Closed by client");
    this.socket = null;
  }

  /** Applies progress in the order received, pacing "done" steps and "ready". */
  private enqueue(message: ServerMessage): void {
    this.pending.push(message);
    this.drain();
  }

  private drain(): void {
    const next = this.pending[0];
    if (!next || this.paceTimer !== undefined) return;
    const gap = !this.paced
      ? 0
      : next.type === "ready"
        ? READY_HOLD_MS
        : next.type === "status" && next.state === "done"
          ? STEP_MIN_MS
          : 0;
    const wait = Math.max(0, this.lastStepAt + gap - Date.now());
    this.paceTimer = setTimeout(() => {
      this.paceTimer = undefined;
      const message = this.pending.shift();
      if (message) {
        if (gap > 0) this.lastStepAt = Date.now();
        this.setState(reduce(this.state, message));
      }
      this.drain();
    }, wait);
  }

  private setState(state: ConnectionState): void {
    this.state = state;
    this.onState(state);
  }

  private send(message: ClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  private sendInput(bytes: Uint8Array<ArrayBuffer>): void {
    if (
      this.state.phase === "ready" &&
      this.socket?.readyState === WebSocket.OPEN
    ) {
      this.socket.send(bytes);
    }
  }
}
