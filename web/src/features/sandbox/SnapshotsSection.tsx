import type { SnapshotsResponse } from "@shared/api";
import {
  CameraIcon,
  EraserIcon,
  HistoryIcon,
  LoaderCircleIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useNavigate } from "react-router";
import { useSnapshotActions, useSnapshots } from "@/lib/queries";
import { cn, formatBytes, timeAgo } from "@/lib/utils";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import { Skeleton } from "@/ui/skeleton";
import { BackupsCard } from "./BackupsCard";
import { useSandboxAgent } from "./SandboxLayout";

const TTL_DAYS = 30;

function nextStartNote(next: SnapshotsResponse["next"]): string | null {
  if (!next) return null;
  return next.mode === "clean"
    ? "The next start is a clean sandbox (Reset)."
    : "The next start restores the snapshot you picked.";
}

export function SnapshotsSection() {
  const agent = useSandboxAgent();
  const snapshots = useSnapshots(agent.id);
  const actions = useSnapshotActions(agent.id);
  const navigate = useNavigate();
  const data = snapshots.data;
  const error =
    actions.snapshotNow.error ?? actions.restore.error ?? actions.reset.error;
  const openTerminal = () => {
    void navigate(`/agents/${agent.id}`);
  };

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold tracking-tight">Snapshots</h2>
          <p className="max-w-xl text-sm text-muted-foreground">
            A snapshot saves every file in the sandbox, including the agent's
            conversation. One is taken automatically before the sandbox sleeps
            or stops. Snapshots expire {TTL_DAYS} days after they were taken or
            last restored.
          </p>
          <details className="max-w-xl text-sm text-muted-foreground">
            <summary className="cursor-pointer text-foreground/80 select-none hover:text-foreground">
              Snapshots or R2 backups?
            </summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>
                <span className="text-foreground">Snapshots</span>: the whole
                filesystem, automatic, fastest to resume. Tied to the agent's
                image version and kept {TTL_DAYS} days.
              </li>
              <li>
                <span className="text-foreground">R2 backups</span> (below):
                /workspace and the agent's conversations, in your bucket.
                Survive agent upgrades, kept 90 days. Manual, or on sleep if you
                turn it on in Settings.
              </li>
            </ul>
          </details>
        </div>
        <div className="flex gap-2">
          <Button
            onClick={() => {
              actions.snapshotNow.mutate();
            }}
            disabled={!data?.running || actions.snapshotNow.isPending}
            title={
              data?.running ? undefined : "Start the sandbox to take a snapshot"
            }
          >
            {actions.snapshotNow.isPending ? (
              <LoaderCircleIcon className="animate-spin" />
            ) : (
              <CameraIcon />
            )}
            Snapshot now
          </Button>
          <ConfirmDialog
            trigger={
              <Button variant="outline" disabled={actions.reset.isPending}>
                <EraserIcon />
                Reset
              </Button>
            }
            title={`Reset the ${agent.displayName} sandbox?`}
            description="The sandbox stops now without saving, and the next start is a clean sandbox with no files or conversation. Existing snapshots are kept, so you can still restore one."
            confirmLabel="Reset sandbox"
            destructive
            onConfirm={() => {
              actions.reset.mutate();
            }}
          />
        </div>
      </div>

      {error && (
        <p className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <TriangleAlertIcon className="size-4" />
          {error.message}
        </p>
      )}
      {nextStartNote(data?.next ?? null) && (
        <p className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
          {nextStartNote(data?.next ?? null)}
          <Button size="sm" variant="outline" onClick={openTerminal}>
            Start now
          </Button>
        </p>
      )}

      {snapshots.isPending ? (
        <Skeleton className="h-40" />
      ) : !data || data.snapshots.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
          <HistoryIcon className="size-5" />
          No snapshots yet.{" "}
          {data?.running
            ? "Take one now, or one is saved when the sandbox sleeps."
            : "One is saved when the sandbox sleeps or stops."}
        </div>
      ) : (
        <ol className="divide-y overflow-hidden rounded-xl border">
          {data.snapshots.map((snapshot, index) => (
            <li
              key={snapshot.id}
              className={cn(
                "flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3",
                !snapshot.restorable && "opacity-60",
              )}
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {timeAgo(snapshot.createdAt)}
                  {index === 0 && (
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      latest
                    </span>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  {new Date(snapshot.createdAt).toLocaleString()} ·{" "}
                  {formatBytes(snapshot.size)}
                </p>
              </div>
              <Badge>
                {snapshot.reason === "auto" ? "Automatic" : "Manual"}
              </Badge>
              {snapshot.restorable ? (
                <ConfirmDialog
                  trigger={
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={actions.restore.isPending}
                    >
                      Restore
                    </Button>
                  }
                  title="Restore this snapshot?"
                  description={`The sandbox stops now without saving, then starts from the snapshot taken ${timeAgo(snapshot.createdAt)}. Changes made since then are lost unless you take a snapshot first.`}
                  confirmLabel="Restore"
                  destructive
                  onConfirm={() => {
                    actions.restore.mutate(snapshot.id, {
                      onSuccess: openTerminal,
                    });
                  }}
                />
              ) : (
                <span
                  className="text-xs text-muted-foreground"
                  title="Snapshots restore only onto the image they were taken from, within 30 days."
                >
                  Can't restore (older image or expired)
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      <BackupsCard />
    </div>
  );
}
