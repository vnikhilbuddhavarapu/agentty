import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CircleCheckIcon,
  LoaderCircleIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { useBackupActions, useBackups, useSnapshots } from "@/lib/queries";
import { cn, formatBytes, timeAgo } from "@/lib/utils";
import { Button } from "@/ui/button";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import { Skeleton } from "@/ui/skeleton";
import { useSandboxAgent } from "./SandboxLayout";

type Status = { tone: "busy" | "ok" | "error"; text: string } | null;

/** R2 backups for this user's sandbox of this agent (separate from snapshots). */
export function BackupsCard() {
  const agent = useSandboxAgent();
  const backups = useBackups(agent.id);
  const running = useSnapshots(agent.id).data?.running ?? false;
  const { backup, restore, remove } = useBackupActions(agent.id);
  const busy = backup.isPending || restore.isPending;
  const when = (key: string | undefined) => {
    const b = backups.data?.backups.find((x) => x.key === key);
    return b ? new Date(b.createdAt).toLocaleString() : "the backup";
  };

  // The most recent action wins; each mutation keeps its own state.
  let status: Status = null;
  if (restore.isPending) {
    status = {
      tone: "busy",
      text: `Restoring ${when(restore.variables)}… the terminals restart when it's done.`,
    };
  } else if (restore.isError) {
    status = {
      tone: "error",
      text: `Restore failed: ${restore.error.message}`,
    };
  } else if (restore.isSuccess) {
    status = {
      tone: "ok",
      text: `Restored ${when(restore.variables)}. Open the Terminal tab; the agent resumes from the backup.`,
    };
  } else if (backup.isPending) {
    status = {
      tone: "busy",
      text: `Backing up /workspace and ${agent.displayName}'s state to R2…`,
    };
  } else if (backup.isError) {
    status = { tone: "error", text: `Backup failed: ${backup.error.message}` };
  } else if (backup.isSuccess) {
    status = { tone: "ok", text: "Backed up to R2." };
  } else if (remove.isError) {
    status = { tone: "error", text: `Delete failed: ${remove.error.message}` };
  }

  return (
    <section className="space-y-4 rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">R2 backups</h3>
          <p className="max-w-xl text-sm text-muted-foreground">
            Your /workspace and {agent.displayName}'s conversations, stored in
            your R2 bucket. Unlike snapshots they work across agent upgrades.
            Kept for 90 days, newest 10 per agent.
          </p>
        </div>
        <Button
          disabled={!running || busy}
          title={running ? undefined : "Open the sandbox to back it up"}
          onClick={() => {
            restore.reset();
            backup.mutate();
          }}
        >
          {backup.isPending ? (
            <LoaderCircleIcon className="animate-spin" />
          ) : (
            <ArchiveIcon />
          )}
          {backup.isPending ? "Backing up…" : "Back up now"}
        </Button>
      </div>

      {status && (
        <output
          aria-live="polite"
          className={cn(
            "flex items-start gap-2 rounded-md border px-3 py-2 text-sm",
            status.tone === "error" && "border-destructive/40 text-destructive",
            status.tone === "ok" &&
              "border-emerald-500/40 text-emerald-700 dark:text-emerald-400",
            status.tone === "busy" && "text-muted-foreground",
          )}
        >
          {status.tone === "busy" ? (
            <LoaderCircleIcon className="mt-0.5 size-4 shrink-0 animate-spin" />
          ) : status.tone === "ok" ? (
            <CircleCheckIcon className="mt-0.5 size-4 shrink-0" />
          ) : (
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
          )}
          {status.text}
        </output>
      )}

      {backups.isPending ? (
        <Skeleton className="h-20" />
      ) : (backups.data?.backups.length ?? 0) === 0 ? (
        <p className="text-sm text-muted-foreground">No backups yet.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {backups.data?.backups.map((b) => {
            const restoring = restore.isPending && restore.variables === b.key;
            return (
              <li
                key={b.key}
                className="flex flex-wrap items-center gap-3 px-3 py-2"
              >
                <div className="min-w-0 flex-1 text-sm">
                  <p>{timeAgo(b.createdAt)}</p>
                  <p className="text-xs text-muted-foreground">
                    {new Date(b.createdAt).toLocaleString()} ·{" "}
                    {formatBytes(b.size)}
                  </p>
                </div>
                <ConfirmDialog
                  trigger={
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!running || busy}
                    >
                      {restoring ? (
                        <LoaderCircleIcon className="animate-spin" />
                      ) : (
                        <ArchiveRestoreIcon />
                      )}
                      {restoring ? "Restoring…" : "Restore"}
                    </Button>
                  }
                  title="Restore this backup?"
                  description="Its files are unpacked over the running sandbox and the terminals restart; the agent resumes from the backup. Files created since then stay unless the backup has the same path."
                  confirmLabel="Restore"
                  onConfirm={() => {
                    backup.reset();
                    restore.mutate(b.key);
                  }}
                />
                <ConfirmDialog
                  trigger={
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="Delete backup"
                      disabled={busy}
                    >
                      <Trash2Icon />
                    </Button>
                  }
                  title="Delete this backup?"
                  description="It's removed from R2 for good."
                  confirmLabel="Delete"
                  destructive
                  onConfirm={() => {
                    remove.mutate(b.key);
                  }}
                />
              </li>
            );
          })}
        </ul>
      )}
      {!running && (
        <p className="text-xs text-muted-foreground">
          Open the sandbox to back it up or restore a backup.
        </p>
      )}
    </section>
  );
}
