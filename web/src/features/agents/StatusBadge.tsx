import type { AgentStatus } from "@shared/api";
import { Badge } from "@/ui/badge";
import { cn } from "@/lib/utils";

const STATUS: Record<
  AgentStatus,
  { label: string; dot: string; title: string; pulse?: boolean }
> = {
  not_started: {
    label: "Not started",
    dot: "bg-muted-foreground/50",
    title: "No sandbox yet",
  },
  active: {
    label: "Active",
    dot: "bg-emerald-500",
    title: "Sandbox running with a terminal open",
    pulse: true,
  },
  idle: {
    label: "Idle",
    dot: "bg-amber-500",
    title:
      "Sandbox running, no terminal open. After 5 minutes idle it saves a snapshot and goes to sleep.",
  },
  sleeping: {
    label: "Sleeping",
    dot: "bg-sky-500",
    title:
      "Stopped with its files saved. Resume restores them and continues the agent.",
  },
  stopped: {
    label: "Stopped",
    dot: "bg-muted-foreground/50",
    title: "Stopped without a saved snapshot. Launch starts a fresh sandbox.",
  },
  error: {
    label: "Unavailable",
    dot: "bg-destructive",
    title: "Couldn't read the sandbox state",
  },
};

/** Dot colour per status, shared by the sidebar. */
export function statusDot(status: AgentStatus): string {
  return STATUS[status].dot;
}

export function StatusBadge({ status }: { status: AgentStatus }) {
  const { label, dot, title, pulse } = STATUS[status];
  return (
    <Badge title={title}>
      <span className="relative flex size-1.5" aria-hidden>
        {pulse && (
          <span
            className={cn(
              "absolute inline-flex size-full animate-ping rounded-full opacity-75",
              dot,
            )}
          />
        )}
        <span
          className={cn("relative inline-flex size-1.5 rounded-full", dot)}
        />
      </span>
      {label}
    </Badge>
  );
}
