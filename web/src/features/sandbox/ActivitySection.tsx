import type { SandboxEventType } from "@shared/api";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CameraIcon,
  CircleAlertIcon,
  EraserIcon,
  HistoryIcon,
  MoonIcon,
  PlayIcon,
  RotateCcwIcon,
  RotateCwIcon,
  SquareIcon,
  TriangleAlertIcon,
  WrenchIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEvents } from "@/lib/queries";
import { cn, timeAgo } from "@/lib/utils";
import { Skeleton } from "@/ui/skeleton";
import { useSandboxAgent } from "./SandboxLayout";

const EVENT: Record<
  SandboxEventType,
  { label: string; icon: ReactNode; error?: boolean }
> = {
  started: { label: "Started a fresh sandbox", icon: <PlayIcon /> },
  restored: { label: "Started from a snapshot", icon: <RotateCcwIcon /> },
  restore_failed: {
    label: "Snapshot didn't start; started clean",
    icon: <CircleAlertIcon />,
    error: true,
  },
  slept: { label: "Went to sleep (snapshot saved)", icon: <MoonIcon /> },
  stopped: { label: "Stopped (snapshot saved)", icon: <SquareIcon /> },
  snapshot: { label: "Snapshot taken", icon: <CameraIcon /> },
  snapshot_failed: {
    label: "Snapshot failed",
    icon: <CircleAlertIcon />,
    error: true,
  },
  restore_requested: { label: "Restore requested", icon: <HistoryIcon /> },
  reset: { label: "Reset to a clean sandbox", icon: <EraserIcon /> },
  tool_call: { label: "MCP tool call", icon: <WrenchIcon /> },
  backup: { label: "Backed up to R2", icon: <ArchiveIcon /> },
  backup_restored: {
    label: "Restored from an R2 backup",
    icon: <ArchiveRestoreIcon />,
  },
  agent_restarted: { label: "Agent restarted", icon: <RotateCwIcon /> },
  backup_failed: {
    label: "R2 backup or restore failed",
    icon: <TriangleAlertIcon />,
    error: true,
  },
};

export function ActivitySection() {
  const agent = useSandboxAgent();
  const events = useEvents(agent.id);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-6">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold tracking-tight">Activity</h2>
        <p className="text-sm text-muted-foreground">
          What happened to the {agent.displayName} sandbox, newest first. MCP
          tool calls will appear here too.
        </p>
      </div>
      {events.isPending ? (
        <Skeleton className="h-40" />
      ) : (events.data?.events.length ?? 0) === 0 ? (
        <p className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
          Nothing yet. Launch the sandbox to get started.
        </p>
      ) : (
        <ol className="relative space-y-4 border-l pl-6">
          {events.data?.events.map((event) => {
            const meta = EVENT[event.type];
            return (
              <li key={`${event.at}-${event.type}`} className="relative">
                <span
                  className={cn(
                    "absolute top-0.5 -left-[35px] flex size-6 items-center justify-center rounded-full border bg-background [&_svg]:size-3.5",
                    meta.error ? "text-destructive" : "text-muted-foreground",
                  )}
                  aria-hidden
                >
                  {meta.icon}
                </span>
                <p
                  className={cn(
                    "text-sm font-medium",
                    meta.error && "text-destructive",
                  )}
                >
                  {meta.label}
                </p>
                <p className="text-xs text-muted-foreground">
                  <time
                    dateTime={new Date(event.at).toISOString()}
                    title={new Date(event.at).toLocaleString()}
                  >
                    {timeAgo(event.at)}
                  </time>
                  {event.detail ? ` · ${event.detail}` : ""}
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
