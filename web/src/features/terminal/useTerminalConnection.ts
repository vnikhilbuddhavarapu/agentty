import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/lib/api";
import {
  initialConnectionState,
  reconnectDelay,
  TerminalConnection,
  terminalUrl,
  type ConnectionState,
  type TerminalTarget,
} from "./connection";
import type { TerminalHandle } from "./create-terminal";

const SESSION_EXPIRED = {
  code: "auth_expired",
  message: "Your sign-in expired. Reload the page to sign in again.",
  retryable: false,
};

/** Distinguishes an expired sign-in from a sandbox problem after a socket drop. */
async function signedIn(): Promise<boolean> {
  try {
    await api.me();
    return true;
  } catch (error) {
    return !(error instanceof ApiError && error.status === 401);
  }
}

export function useTerminalConnection(
  target: TerminalTarget,
  handle: TerminalHandle | null,
  /** The sandbox is already running: skip the paced launch checklist. */
  warm: boolean,
) {
  const { agentId, session, kind, model } = target;
  const [state, setState] = useState<ConnectionState>(initialConnectionState);
  const [attempt, setAttempt] = useState(0);
  const everReady = useRef(false);
  const retries = useRef(0);
  const lastTab = useRef("");
  const warmRef = useRef(warm);
  useEffect(() => {
    warmRef.current = warm;
  }, [warm]);

  useEffect(() => {
    if (!handle) return undefined;
    // A new tab starts over.
    const tab = `${agentId}/${session}`;
    if (lastTab.current !== tab) {
      lastTab.current = tab;
      everReady.current = false;
      retries.current = 0;
    }
    // A retry or reconnect reuses the terminal; tmux redraws the screen.
    if (attempt > 0) handle.term.reset();
    handle.fit();
    const connection = new TerminalConnection(
      handle.term,
      (next) => {
        if (next.phase === "ready") {
          everReady.current = true;
          retries.current = 0;
        }
        setState(next);
      },
      !warmRef.current,
    );
    connection.connect(
      terminalUrl(
        window.location,
        { agentId, session, kind, model },
        handle.term.cols,
        handle.term.rows,
      ),
    );
    return () => {
      connection.dispose();
    };
  }, [agentId, session, kind, model, handle, attempt]);

  // Dropped connection: reattach with backoff, unless the sign-in expired.
  useEffect(() => {
    if (state.phase !== "closed") return undefined;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const handleDrop = async () => {
      const ok = await signedIn();
      if (cancelled) return;
      if (!ok) {
        setState((s) => ({ ...s, phase: "error", error: SESSION_EXPIRED }));
        return;
      }
      if (!everReady.current) return; // failed before starting: Retry button
      const retry = retries.current;
      retries.current += 1;
      setState((s) => ({ ...s, phase: "reconnecting", retry: retry + 1 }));
      timer = setTimeout(() => {
        setAttempt((n) => n + 1);
      }, reconnectDelay(retry));
    };
    void handleDrop();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [state.phase]);

  const retry = useCallback(() => {
    retries.current = 0;
    setState(initialConnectionState);
    setAttempt((n) => n + 1);
  }, []);

  return { state, retry };
}
