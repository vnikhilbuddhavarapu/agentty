import type { LaunchStep, StepId, StepState } from "@shared/protocol";
import { CheckIcon, LoaderCircleIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const ICON: Record<StepState, ReactNode> = {
  pending: <span className="size-1.5 rounded-full bg-muted-foreground/40" />,
  active: <LoaderCircleIcon className="size-4 animate-spin" />,
  done: <CheckIcon className="size-4" />,
  error: <XIcon className="size-4" />,
};

export function StepList({
  steps,
  states,
}: {
  steps: LaunchStep[];
  states: Partial<Record<StepId, StepState>>;
}) {
  return (
    <ol className="w-full space-y-1" aria-label="Launch progress">
      {steps.map((step) => {
        const state = states[step.id] ?? "pending";
        return (
          <li
            key={step.id}
            className={cn(
              "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors duration-300",
              state === "active" && "bg-accent text-foreground",
              state === "done" && "text-muted-foreground",
              state === "pending" && "text-muted-foreground/60",
              state === "error" && "bg-destructive/10 text-destructive",
            )}
            aria-current={state === "active" ? "step" : undefined}
          >
            <span
              className={cn(
                "flex size-5 items-center justify-center rounded-full",
                state === "done" && "bg-emerald-500/15 text-emerald-500",
              )}
              aria-hidden
            >
              {ICON[state]}
            </span>
            <span>{step.label}</span>
            <span className="sr-only">({state})</span>
          </li>
        );
      })}
    </ol>
  );
}
