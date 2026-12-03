import type { SnapshotRecord } from "../../shared/api";
import type { ContainerPort } from "./ports";
import { run } from "./sessions";

/** Sleep after the last terminal closes: snapshot, then stop. */
export const IDLE_STOP_MS = 5 * 60 * 1000;
/** Retry an automatic sleep whose snapshot failed. */
export const SLEEP_RETRY_MS = 10 * 60 * 1000;
/** Snapshot records kept per sandbox (handles expire after 30 days anyway). */
export const MAX_SNAPSHOTS = 10;
/** Containers snapshots expire 30 days after creation or last restore. */
export const SNAPSHOT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface SnapshotStore {
  list(): SnapshotRecord[];
  save(records: SnapshotRecord[]): void;
}

/** A one-off choice for the next start, set by Restore or Reset. */
export type NextStart = { mode: "clean" } | { mode: "snapshot"; id: string };

export function restorable(
  record: SnapshotRecord,
  image: string | undefined,
  now: number,
): boolean {
  return record.image === image && now - record.createdAt < SNAPSHOT_TTL_MS;
}

/**
 * What the next start restores: a chosen snapshot (Restore), nothing (Reset),
 * or by default the newest snapshot this image can restore.
 */
export function restorePoint(
  records: SnapshotRecord[],
  image: string | undefined,
  now: number,
  next?: NextStart,
): SnapshotRecord | null {
  if (next?.mode === "clean") return null;
  const usable = records.filter((r) => restorable(r, image, now));
  if (next?.mode === "snapshot") {
    return usable.find((r) => r.id === next.id) ?? usable[0] ?? null;
  }
  return usable[0] ?? null;
}

/** Saves the filesystem while the sandbox keeps running (Snapshot now). */
export async function takeSnapshot(
  container: ContainerPort,
  store: SnapshotStore,
  {
    reason,
    image,
    now,
  }: { reason: SnapshotRecord["reason"]; image: string; now: number },
): Promise<SnapshotRecord> {
  // Flush file writes so the snapshot is consistent.
  await run(container, ["sync"]);
  const snapshot = await container.snapshotContainer({
    name: `${reason}-${now}`,
  });
  const record: SnapshotRecord = {
    id: snapshot.id,
    size: snapshot.size,
    createdAt: now,
    reason,
    image,
  };
  store.save([record, ...store.list()].slice(0, MAX_SNAPSHOTS));
  return record;
}

/** Saves the filesystem, records it, then stops the container. */
export async function sleepContainer(
  container: ContainerPort,
  store: SnapshotStore,
  options: { reason: SnapshotRecord["reason"]; image: string; now: number },
): Promise<SnapshotRecord> {
  const record = await takeSnapshot(container, store, options);
  await container.destroy("Sleeping: snapshot saved");
  return record;
}
