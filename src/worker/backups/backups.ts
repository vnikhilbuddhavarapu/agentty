/** R2 backups of /workspace and agent state, stored per user (D-13). */

/** All parts but the last must be the same size and at least 5 MiB (R2 multipart). */
export const PART_SIZE = 10 * 1024 * 1024;
export const KEEP_PER_AGENT = 10;

// Access uids are UUIDs; the local dev identity is "dev:<sha256>".
const UID = /^[A-Za-z0-9:_-]{1,128}$/;
const AGENT = /^[a-z0-9-]{1,40}$/;

/** The parts of R2 the backups use; R2Bucket satisfies these, tests pass fakes. */
export interface BackupObject {
  key: string;
  size: number;
  uploaded: Date;
  customMetadata?: Record<string, string>;
}
export interface ListBucket {
  list(options: R2ListOptions): Promise<{
    objects: BackupObject[];
    truncated: boolean;
    cursor?: string;
  }>;
}
export interface MultipartUploadPort {
  uploadPart(partNumber: number, value: Uint8Array): Promise<R2UploadedPart>;
  complete(parts: R2UploadedPart[]): Promise<unknown>;
  abort(): Promise<void>;
}
export interface UploadBucket {
  createMultipartUpload(
    key: string,
    options?: R2MultipartOptions,
  ): Promise<MultipartUploadPort>;
}

export interface BackupRecord {
  key: string;
  agentId: string;
  email: string;
  size: number;
  createdAt: number;
}

/** Everything of one user lives under this prefix; built from the verified identity only. */
export function userPrefix(uid: string): string {
  if (!UID.test(uid)) throw new Error("Invalid user id");
  return `users/${uid}/`;
}

export function agentPrefix(uid: string, agentId: string): string {
  if (!AGENT.test(agentId)) throw new Error("Invalid agent id");
  return `${userPrefix(uid)}${agentId}/`;
}

export function backupKey(uid: string, agentId: string, now: number): string {
  const stamp = new Date(now).toISOString().replace(/[:.]/g, "-");
  return `${agentPrefix(uid, agentId)}${stamp}.tar.gz`;
}

/** True only for a backup object inside this user's (and agent's, if given) prefix. */
export function ownsKey(uid: string, key: string, agentId?: string): boolean {
  if (!UID.test(uid) || (agentId !== undefined && !AGENT.test(agentId))) {
    return false;
  }
  const prefix = agentId ? agentPrefix(uid, agentId) : userPrefix(uid);
  const rest = key.slice(prefix.length);
  return (
    key.startsWith(prefix) &&
    !key.includes("..") &&
    /^([a-z0-9-]+\/)?[0-9TZ-]+\.tar\.gz$/.test(rest)
  );
}

export function toRecord(object: BackupObject): BackupRecord {
  return {
    key: object.key,
    agentId: object.customMetadata?.["agent"] ?? object.key.split("/")[2] ?? "",
    email: object.customMetadata?.["email"] ?? "",
    size: object.size,
    createdAt: object.uploaded.getTime(),
  };
}

/** Lists every object under a prefix (follows the cursor), newest first. */
export async function listBackups(
  bucket: ListBucket,
  prefix: string,
): Promise<BackupRecord[]> {
  const records: BackupRecord[] = [];
  let cursor: string | undefined;
  do {
    // Sequential on purpose: each page needs the previous cursor.
    // eslint-disable-next-line no-await-in-loop
    const page = await bucket.list({
      prefix,
      include: ["customMetadata"],
      ...(cursor ? { cursor } : {}),
    });
    records.push(...page.objects.map(toRecord));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return records.toSorted((a, b) => b.createdAt - a.createdAt);
}

/**
 * Streams an unknown-length body into R2 as a multipart upload in fixed-size
 * parts. Any failure aborts the upload, so no partial backup is left behind.
 */
export async function uploadStream(
  bucket: UploadBucket,
  key: string,
  body: ReadableStream,
  customMetadata: Record<string, string>,
  partSize = PART_SIZE,
): Promise<number> {
  const upload = await bucket.createMultipartUpload(key, {
    customMetadata,
    httpMetadata: { contentType: "application/gzip" },
  });
  const parts: R2UploadedPart[] = [];
  let buffer = new Uint8Array(partSize);
  let filled = 0;
  let total = 0;
  const flush = async (bytes: Uint8Array) => {
    parts.push(await upload.uploadPart(parts.length + 1, bytes));
  };
  try {
    for await (const chunk of body as AsyncIterable<unknown>) {
      if (!(chunk instanceof Uint8Array)) {
        throw new Error("Unexpected chunk in the backup stream");
      }
      let offset = 0;
      while (offset < chunk.length) {
        const n = Math.min(partSize - filled, chunk.length - offset);
        buffer.set(chunk.subarray(offset, offset + n), filled);
        filled += n;
        offset += n;
        total += n;
        if (filled === partSize) {
          // Sequential on purpose: parts are numbered and buffered in order.
          // eslint-disable-next-line no-await-in-loop
          await flush(buffer);
          buffer = new Uint8Array(partSize);
          filled = 0;
        }
      }
    }
    if (filled > 0 || parts.length === 0) await flush(buffer.slice(0, filled));
    await upload.complete(parts);
    return total;
  } catch (error) {
    await upload.abort().catch(() => {});
    throw error;
  }
}
