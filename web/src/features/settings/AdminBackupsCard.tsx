import { SearchIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import type { BackupItem } from "@/lib/api";
import { useAdminBackups } from "@/lib/queries";
import { formatBytes, timeAgo } from "@/lib/utils";
import { Button } from "@/ui/button";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import { SettingsSection } from "@/ui/settings-controls";
import { Skeleton } from "@/ui/skeleton";

/** Owner-only: every user's R2 backups, grouped by email. */
export function AdminBackupsCard() {
  const { list, remove } = useAdminBackups(true);
  const [filter, setFilter] = useState("");
  const all = list.data?.backups ?? [];
  const total = all.reduce((sum, b) => sum + b.size, 0);
  const query = filter.trim().toLowerCase();
  const groups = new Map<string, BackupItem[]>();
  for (const b of all) {
    const who = b.email || "unknown user";
    if (
      query &&
      !who.toLowerCase().includes(query) &&
      !b.agentId.includes(query)
    )
      continue;
    groups.set(who, [...(groups.get(who) ?? []), b]);
  }

  return (
    <SettingsSection
      id="backups"
      title="Backups"
      description="Every user's R2 backups. Objects are deleted automatically after 90 days; each user keeps their newest 10 per agent."
      aside={
        <span className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground">
          {all.length} · {formatBytes(total)}
        </span>
      }
    >
      <div className="space-y-5 py-5">
        {all.length > 0 && (
          <label className="relative block sm:w-72">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
              }}
              placeholder="Filter by email or agent"
              aria-label="Filter backups"
              className="h-9 w-full rounded-md border bg-background pr-3 pl-9 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
          </label>
        )}

        {list.isPending ? (
          <Skeleton className="h-24" />
        ) : list.isError ? (
          <p className="flex items-center gap-2 text-sm text-destructive">
            <TriangleAlertIcon className="size-4" /> Couldn't load backups:{" "}
            {list.error.message}
          </p>
        ) : all.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            No backups yet.
          </p>
        ) : groups.size === 0 ? (
          <p className="text-sm text-muted-foreground">
            No backups match “{filter}”.
          </p>
        ) : (
          [...groups].map(([who, items]) => (
            <div key={who} className="overflow-hidden rounded-lg border">
              <div className="flex items-center justify-between gap-3 border-b bg-muted/40 px-4 py-2.5">
                <p className="truncate text-sm font-medium">{who}</p>
                <p className="shrink-0 text-xs text-muted-foreground">
                  {items.length} backup{items.length === 1 ? "" : "s"} ·{" "}
                  {formatBytes(items.reduce((s, b) => s + b.size, 0))}
                </p>
              </div>
              <ul className="divide-y">
                {items.map((b) => (
                  <li
                    key={b.key}
                    className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-4 px-4 py-2.5 text-sm"
                  >
                    <div className="min-w-0">
                      <p className="truncate">{b.agentId}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {new Date(b.createdAt).toLocaleString()} ·{" "}
                        {timeAgo(b.createdAt)}
                      </p>
                    </div>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {formatBytes(b.size)}
                    </span>
                    <ConfirmDialog
                      trigger={
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`Delete ${who}'s ${b.agentId} backup`}
                          disabled={remove.isPending}
                        >
                          <Trash2Icon />
                        </Button>
                      }
                      title="Delete this backup?"
                      description={`Removes ${who}'s ${b.agentId} backup from ${new Date(b.createdAt).toLocaleString()} for good.`}
                      confirmLabel="Delete"
                      destructive
                      onConfirm={() => {
                        remove.mutate(b.key);
                      }}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
        {remove.isError && (
          <p className="text-sm text-destructive">
            Delete failed: {remove.error.message}
          </p>
        )}
      </div>
    </SettingsSection>
  );
}
