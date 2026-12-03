import { DEFAULT_CONFIG, type OwnerConfig } from "../../../src/shared/settings";
import type { SandboxStatus } from "../../../src/shared/api";
import type { McpServer } from "../../../src/shared/mcp";
import type {
  BackupObject,
  ListBucket,
  UploadBucket,
} from "../../../src/worker/backups/backups";
import type { StoredTokens } from "../../../src/worker/mcp/oauth";
import type { PendingLogin } from "../../../src/worker/registry/UserRegistry";
import type {
  ConfigNamespace,
  RegistryNamespace,
  SandboxNamespace,
} from "../../../src/worker/router";
import type {
  ContainerPort,
  TerminalSocket,
} from "../../../src/worker/sandbox/ports";

export interface FakeContainer extends ContainerPort {
  started: ContainerStartupOptions[];
  execs: { cmd: string[]; options: ContainerExecOptions | undefined }[];
  intercepts: { kind: "http" | "https"; addr: string; binding: Fetcher }[];
  snapshots: ContainerSnapshot[];
  destroyed: number;
  setRunning(running: boolean): void;
}

/** A process that exits with `exitCode` and echoes nothing. */
function fakeProcess(exitCode: number, pty: boolean): ExecProcess {
  const stdout = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("$ "));
      controller.close();
    },
  });
  return {
    stdin: pty ? new WritableStream() : null,
    stdout,
    stderr: null,
    pid: 1,
    isPty: pty,
    exitCode: Promise.resolve(exitCode),
    output: () =>
      Promise.resolve({
        stdout: new ArrayBuffer(0),
        stderr: new ArrayBuffer(0),
        exitCode,
      }),
    kill: () => {},
    resize: () => {},
  };
}

export function createFakeContainer(
  images: Record<string, string>,
  { running = false, probeExitCode = 0, sessionExists = false } = {},
): FakeContainer {
  let isRunning = running;
  const fake: FakeContainer = {
    started: [],
    execs: [],
    intercepts: [],
    snapshots: [],
    destroyed: 0,
    get running() {
      return isRunning;
    },
    images,
    setRunning(value) {
      isRunning = value;
    },
    start(options) {
      if (options) fake.started.push(options);
      isRunning = true;
    },
    setInactivityTimeout: () => Promise.resolve(),
    snapshotContainer(options) {
      const snapshot = {
        id: `snap-${fake.snapshots.length + 1}`,
        size: 1024,
        ...(options?.name ? { name: options.name } : {}),
      };
      fake.snapshots.push(snapshot);
      return Promise.resolve(snapshot);
    },
    destroy() {
      fake.destroyed += 1;
      isRunning = false;
      return Promise.resolve();
    },
    // A running container's monitor() settles only when it stops.
    monitor: () => new Promise<void>(() => {}),
    interceptAllOutboundHttp(binding) {
      fake.intercepts.push({ kind: "http", addr: "*", binding });
      return Promise.resolve();
    },
    interceptOutboundHttps(addr, binding) {
      fake.intercepts.push({ kind: "https", addr, binding });
      return Promise.resolve();
    },
    exec(cmd, options) {
      fake.execs.push({ cmd, options });
      const code =
        cmd[0] === "true"
          ? probeExitCode
          : cmd[1] === "has-session"
            ? sessionExists
              ? 0
              : 1
            : 0;
      return Promise.resolve(fakeProcess(code, Boolean(options?.pty)));
    },
  };
  return fake;
}

export interface FakeSocket extends TerminalSocket {
  sent: (string | ArrayBuffer | ArrayBufferView)[];
  closed: { code: number; reason: string } | undefined;
  /** JSON messages sent so far, in order. */
  messages(): unknown[];
}

export function createFakeSocket(): FakeSocket {
  const socket: FakeSocket = {
    sent: [],
    closed: undefined,
    send(data) {
      socket.sent.push(data);
    },
    close(code, reason) {
      socket.closed = { code, reason };
    },
    onMessage: () => {},
    onClose: () => {},
    messages() {
      return socket.sent
        .filter((d): d is string => typeof d === "string")
        .map((d): unknown => JSON.parse(d));
    },
  };
  return socket;
}

/** A Fetcher stand-in for the Outbound binding; never called in these tests. */
export const fakeOutbound: Fetcher = {
  fetch: () => Promise.reject(new Error("not called")),
  connect: () => {
    throw new Error("not called");
  },
};

/** Every SandboxNamespace stub method with a harmless default; tests override what they check. */
export function fakeSandboxStub(
  overrides: Partial<ReturnType<SandboxNamespace["getByName"]>> = {},
): ReturnType<SandboxNamespace["getByName"]> {
  return {
    fetch: () => Promise.resolve(new Response("")),
    stop: () => Promise.resolve(),
    sessions: () => Promise.resolve([]),
    closeSession: () => Promise.resolve(),
    labelSession: () => Promise.resolve(),
    clipboard: () => Promise.resolve(""),
    backupNow: () => Promise.reject(new Error("The sandbox isn't running")),
    restartAgent: () => Promise.resolve(),
    restoreBackup: () => Promise.resolve(),
    getSettings: (defaults) => Promise.resolve(defaults),
    putSettings: () => Promise.resolve(),
    listSnapshots: () =>
      Promise.resolve({ snapshots: [], next: null, running: false }),
    snapshotNow: () => Promise.reject(new Error("The sandbox isn't running")),
    restore: () => Promise.resolve(),
    reset: () => Promise.resolve(),
    events: () => Promise.resolve([]),
    ...overrides,
  };
}

/** An in-memory AppConfig namespace. */
export function fakeConfig(
  initial: OwnerConfig = DEFAULT_CONFIG,
): ConfigNamespace & {
  current(): OwnerConfig;
  shared(): McpServer[];
} {
  let config = initial;
  let servers: McpServer[] = [];
  return {
    current: () => config,
    shared: () => servers,
    getByName: () => ({
      get: () => Promise.resolve(config),
      put: (next) => {
        config = next;
        return Promise.resolve();
      },
      listMcp: () => Promise.resolve(servers),
      saveMcp: (next) => {
        servers = next;
        return Promise.resolve();
      },
    }),
  };
}

/** An in-memory UserRegistry namespace (one user); `entries` seeds sandbox states. */
export function fakeRegistry(
  entries: Record<string, SandboxStatus> = {},
): RegistryNamespace & {
  own(): McpServer[];
  values(): Record<string, Record<string, string>>;
} {
  let servers: McpServer[] = [];
  const credentials: Record<string, Record<string, string>> = {};
  const pendingLogins: Record<string, PendingLogin> = {};
  const tokens: Record<string, StoredTokens> = {};
  return {
    own: () => servers,
    values: () => credentials,
    getByName: () => ({
      list: () => Promise.resolve(entries),
      listMcp: () => Promise.resolve(servers),
      saveMcp: (next) => {
        servers = next;
        return Promise.resolve();
      },
      setCredentials: (id, v) => {
        credentials[id] = v;
        return Promise.resolve();
      },
      clearCredentials: (id) => {
        delete credentials[id];
        return Promise.resolve();
      },
      savePending: (state, pending) => {
        pendingLogins[state] = pending;
        return Promise.resolve();
      },
      takePending: (state) => {
        const pending = pendingLogins[state] ?? null;
        delete pendingLogins[state];
        return Promise.resolve(pending);
      },
      saveTokens: (id, t) => {
        tokens[id] = t;
        return Promise.resolve();
      },
      oauthConnected: () => Promise.resolve(Object.keys(tokens)),
      credentialNames: () =>
        Promise.resolve(
          Object.fromEntries(
            Object.entries(credentials).map(([k, v]) => [k, Object.keys(v)]),
          ),
        ),
    }),
  };
}

/** In-memory R2 bucket: list (prefix, metadata), delete, and multipart uploads. */
export function fakeBucket(
  seed: {
    key: string;
    size?: number;
    uploaded?: number;
    meta?: Record<string, string>;
  }[] = [],
) {
  const objects = new Map<string, Omit<BackupObject, "key">>(
    seed.map((o) => [
      o.key,
      {
        size: o.size ?? 1,
        uploaded: new Date(o.uploaded ?? 0),
        customMetadata: o.meta ?? {},
      },
    ]),
  );
  const aborted: string[] = [];
  const parts: number[][] = [];
  const bucket: ListBucket &
    UploadBucket & { delete(keys: string | string[]): Promise<void> } = {
    list: ({ prefix = "" }) =>
      Promise.resolve({
        objects: [...objects]
          .filter(([key]) => key.startsWith(prefix))
          .map(([key, o]) => Object.assign({ key }, o)),
        truncated: false,
      }),
    delete: (keys) => {
      for (const key of Array.isArray(keys) ? keys : [keys])
        objects.delete(key);
      return Promise.resolve();
    },
    createMultipartUpload: (key, options) => {
      const sizes: number[] = [];
      parts.push(sizes);
      return Promise.resolve({
        uploadPart: (n, value) => {
          sizes.push(value.byteLength);
          return Promise.resolve({ partNumber: n, etag: `e${n}` });
        },
        complete: () => {
          objects.set(key, {
            size: sizes.reduce((a, b) => a + b, 0),
            uploaded: new Date(),
            customMetadata: options?.customMetadata ?? {},
          });
          return Promise.resolve({});
        },
        abort: () => {
          aborted.push(key);
          return Promise.resolve();
        },
      });
    },
  };
  return { bucket, objects, aborted, parts };
}
