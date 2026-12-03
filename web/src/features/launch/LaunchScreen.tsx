import type { AgentSummary } from "@shared/api";
import { launchSteps } from "@shared/protocol";
import { RotateCwIcon } from "lucide-react";
import { useEffect, useState } from "react";
import type { ConnectionState } from "@/features/terminal/connection";
import { Button } from "@/ui/button";
import { AgentSpinner } from "./AgentSpinner";
import { StepList } from "./StepList";

const SOFT_TIMEOUT_S = 60;

function useElapsedSeconds(running: boolean): number {
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(startedAt);
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [running]);
  return Math.floor((now - startedAt) / 1000);
}

export function LaunchScreen({
  agent,
  name = agent.displayName,
  state,
  onRetry,
}: {
  agent: AgentSummary;
  /** What is being started, e.g. the agent or "Shell". */
  name?: string;
  state: ConnectionState;
  onRetry: () => void;
}) {
  const failed = state.phase === "error" || state.phase === "closed";
  const elapsed = useElapsedSeconds(!failed);
  const [showDetails, setShowDetails] = useState(false);
  const message =
    state.error?.message ??
    (state.phase === "closed" ? state.closeReason : undefined);

  return (
    <div className="flex w-full max-w-sm animate-in flex-col items-center gap-6 duration-500 fade-in-0 zoom-in-95">
      <AgentSpinner
        agentId={agent.id}
        name={agent.displayName}
        accentColor={agent.accentColor}
        spinning={!failed}
        failed={failed}
      />

      <div className="space-y-1 text-center">
        <h1 className="text-lg font-semibold tracking-tight">
          {failed ? `Couldn't start ${name}` : `Starting ${name}`}
        </h1>
        <p
          className="text-sm text-muted-foreground tabular-nums"
          aria-live="polite"
        >
          {failed ? message : `${elapsed}s`}
        </p>
      </div>

      <StepList steps={launchSteps(name)} states={state.steps} />

      {!failed && elapsed >= SOFT_TIMEOUT_S && (
        <p className="text-center text-xs text-muted-foreground">
          This is taking longer than usual. The first start builds the sandbox
          and can take a few minutes.
        </p>
      )}

      {failed && (
        <div className="flex w-full flex-col items-center gap-3">
          <Button onClick={onRetry}>
            <RotateCwIcon />
            Retry
          </Button>
          {state.detail && (
            <>
              <button
                type="button"
                className="text-xs text-muted-foreground underline-offset-4 hover:underline"
                onClick={() => {
                  setShowDetails((v) => !v);
                }}
                aria-expanded={showDetails}
              >
                {showDetails ? "Hide details" : "Show details"}
              </button>
              {showDetails && (
                <pre className="max-h-40 w-full overflow-auto rounded-md border bg-muted p-3 font-mono text-xs whitespace-pre-wrap">
                  {state.detail}
                </pre>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
