import { DurableObject } from "cloudflare:workers";
import { defaultModel, gatewayHost, getAgent } from "../../agents";
import {
  MAX_LABEL_LENGTH,
  type SandboxEvent,
  type SandboxStatus,
  type SessionInfo,
  type SnapshotRecord,
  type SnapshotsResponse,
} from "../../shared/api";
import { SESSION_NAME } from "../../shared/protocol";
import type { McpLaunchServer } from "../../shared/mcp";
import type { SandboxSettings } from "../../shared/settings";
import {
  agentPrefix,
  backupKey,
  KEEP_PER_AGENT,
  listBackups,
  ownsKey,
  uploadStream,
  type BackupRecord,
} from "../backups/backups";
import { launchServers, visibleServers } from "../mcp/resolve";
import type { ToolCallRecord } from "../outbound/Outbound";
import { jsonError } from "../http";
import {
  IDLE_STOP_MS,
  restorable,
  restorePoint,
  SLEEP_RETRY_MS,
  sleepContainer,
  takeSnapshot,
  type NextStart,
  type SnapshotStore,
} from "./lifecycle";
import { wrapWebSocket, type ContainerPort } from "./ports";
import { INACTIVITY_TIMEOUT_MS, runTerminal } from "./session";
import {
  run,
  closeSession,
  listSessions,
  readClipboard,
  setSessionMeta,
} from "./sessions";

/** Headers the Worker sets when it routes a verified request here. */
export const SANDBOX_HEADERS = {
  uid: "x-sod-uid",
  email: "x-sod-email",
  agent: "x-sod-agent",
  model: "x-sod-model",
  session: "x-sod-session",
  kind: "x-sod-kind",
  cols: "x-sod-cols",
  rows: "x-sod-rows",
} as const;

const LAST_STARTED_KEY = "lastStartedAt";
const OWNER_KEY = "owner";
const SNAPSHOTS_KEY = "snapshots";
const EVENTS_KEY = "events";
const NEXT_START_KEY = "nextStart";
const SETTINGS_KEY = "settings";

/** Archives /workspace and each agent's state; only paths that exist are included. */
const BACKUP_SCRIPT = [
  "cd / && set --",
  'for p in workspace root/.claude root/.claude.json root/.codex root/.local/share/opencode root/.config/opencode root/.pi root/.gemini; do [ -e "$p" ] && set -- "$@" "$p"; done',
  'exec tar -czf - --exclude=node_modules --exclude=.cache --warning=no-file-changed "$@"',
].join("; ");

const formatBytes = (n: number) =>
  n >= 1024 * 1024
    ? `${(n / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(n / 1024))} KB`;
const MAX_EVENTS = 50;
const modelKey = (session: string) => `model:${session}`;

interface Owner {
  uid: string;
  email: string;
  agentId: string;
}

/** One per user per agent, named `${uid}:${agentId}` from the verified JWT. */
export class AgentSandbox extends DurableObject<Env> {
  private queue: Promise<unknown> = Promise.resolve();
  /** Open terminal sockets. In memory is enough: open sockets keep this object alive. */
  private terminals = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const container = ctx.container;
    if (container?.running) {
      void ctx.blockConcurrencyWhile(async () => {
        // A restarted Durable Object starts without a timeout (container docs),
        // and with no terminals attached it should still go to sleep.
        await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);
        if ((await ctx.storage.getAlarm()) === null) {
          await ctx.storage.setAlarm(Date.now() + IDLE_STOP_MS);
        }
      });
    }
  }

  status(): SandboxStatus {
    return {
      running: this.ctx.container?.running ?? false,
      terminals: this.terminals,
      lastStartedAt: this.ctx.storage.kv.get<number>(LAST_STARTED_KEY) ?? null,
      model: this.ctx.storage.kv.get<string>(modelKey("main")) ?? null,
      lastSnapshotAt: this.snapshots.list()[0]?.createdAt ?? null,
    };
  }

  /** Newest first, with whether each can be restored onto the current image. */
  listSnapshots(): SnapshotsResponse {
    const image = this.image();
    const now = Date.now();
    return {
      snapshots: this.snapshots
        .list()
        // The list is freshly read from storage, so adding the flag in place is safe.
        .map((r) =>
          Object.assign(r, { restorable: restorable(r, image, now) }),
        ),
      next: this.ctx.storage.kv.get<NextStart>(NEXT_START_KEY) ?? null,
      running: this.ctx.container?.running ?? false,
    };
  }

  /**
   * Streams /workspace and the agent's state to R2 under this user's prefix,
   * then keeps only the newest KEEP_PER_AGENT backups for this agent.
   */
  async backupNow(reason: "manual" | "auto" = "manual"): Promise<BackupRecord> {
    const container = this.ctx.container;
    const owner = this.ctx.storage.kv.get<Owner>(OWNER_KEY);
    if (!container?.running || !owner?.email) {
      throw new Error("The sandbox isn't running");
    }
    const key = backupKey(owner.uid, owner.agentId, Date.now());
    try {
      const proc = await container.exec(["sh", "-c", BACKUP_SCRIPT], {
        stderr: "ignore",
      });
      if (!proc.stdout) throw new Error("tar produced no output");
      const size = await uploadStream(this.env.BACKUPS, key, proc.stdout, {
        email: owner.email,
        agent: owner.agentId,
        reason,
      });
      // GNU tar exits 1 when a file changed while being read; the archive is still valid.
      const code = await proc.exitCode;
      if (code > 1) {
        await this.env.BACKUPS.delete(key);
        throw new Error(`tar failed (exit ${code})`);
      }
      const all = await listBackups(
        this.env.BACKUPS,
        agentPrefix(owner.uid, owner.agentId),
      );
      const old = all.slice(KEEP_PER_AGENT).map((b) => b.key);
      if (old.length > 0) await this.env.BACKUPS.delete(old);
      this.event("backup", `Backed up to R2 (${formatBytes(size)}, ${reason})`);
      return {
        key,
        agentId: owner.agentId,
        email: owner.email,
        size,
        createdAt: Date.now(),
      };
    } catch (error) {
      this.event(
        "backup_failed",
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    }
  }

  /**
   * Unpacks one of this user's backups over the running sandbox, then ends
   * the tmux sessions so the agent resumes from the restored state.
   */
  async restoreBackup(key: string): Promise<void> {
    const container = this.ctx.container;
    const owner = this.ctx.storage.kv.get<Owner>(OWNER_KEY);
    if (!container?.running || !owner) {
      throw new Error(
        "Open the sandbox first: backups restore into a running sandbox",
      );
    }
    if (!ownsKey(owner.uid, key, owner.agentId))
      throw new Error("No such backup");
    const object = await this.env.BACKUPS.get(key);
    if (!object) throw new Error("No such backup");
    await run(container, ["tmux", "kill-server"]);
    const proc = await container.exec(["tar", "-xzf", "-", "-C", "/"], {
      stdin: object.body,
      stdout: "ignore",
      stderr: "ignore",
    });
    const code = await proc.exitCode;
    if (code !== 0) {
      this.event(
        "backup_failed",
        `Restore of ${key.split("/").pop()} failed (tar exit ${code})`,
      );
      throw new Error(`Restore failed (tar exit ${code})`);
    }
    this.event("backup_restored", `Restored ${key.split("/").pop()} from R2`);
  }

  /**
   * Ends every tmux session (files untouched). The next connection relaunches
   * the agent with the current settings and it resumes its conversation.
   */
  async restartAgent(): Promise<void> {
    const container = this.ctx.container;
    if (!container?.running) throw new Error("The sandbox isn't running");
    await run(container, ["tmux", "kill-server"]);
    this.event("agent_restarted", "Agent restarted with the current settings");
  }

  /** Snapshot now: saves the files while the sandbox keeps running. */
  async snapshotNow(): Promise<SnapshotRecord> {
    const container = this.ctx.container;
    const image = this.image();
    if (!container?.running || !image) {
      throw new Error("The sandbox isn't running");
    }
    try {
      const record = await this.exclusive(() =>
        takeSnapshot(container, this.snapshots, {
          reason: "manual",
          image,
          now: Date.now(),
        }),
      );
      this.event("snapshot", `Snapshot ${record.id} saved`);
      return record;
    } catch (error) {
      this.event(
        "snapshot_failed",
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    } finally {
      await this.report();
    }
  }

  /**
   * Restore: stop the sandbox without saving and start the chosen snapshot
   * next time. Unsaved changes since the last snapshot are lost (the UI says so).
   */
  async restore(id: string): Promise<void> {
    const record = this.listSnapshots().snapshots.find((r) => r.id === id);
    if (!record?.restorable) throw new Error("That snapshot can't be restored");
    this.ctx.storage.kv.put<NextStart>(NEXT_START_KEY, {
      mode: "snapshot",
      id,
    });
    await this.discard();
    this.event("restore_requested", `Next start restores snapshot ${id}`);
    await this.report();
  }

  /** Reset: stop without saving; the next start is a clean sandbox. Snapshots are kept. */
  async reset(): Promise<void> {
    this.ctx.storage.kv.put<NextStart>(NEXT_START_KEY, { mode: "clean" });
    await this.discard();
    this.event("reset", "Next start is a clean sandbox");
    await this.report();
  }

  private async discard(): Promise<void> {
    const container = this.ctx.container;
    await this.ctx.storage.deleteAlarm();
    if (container?.running) {
      await this.exclusive(() => container.destroy("Stopped without saving"));
    }
  }

  /** Newest first. */
  events(): SandboxEvent[] {
    return this.ctx.storage.kv.get<SandboxEvent[]>(EVENTS_KEY) ?? [];
  }

  /** Manual stop: snapshot, then stop. Throws (and keeps running) if the snapshot fails. */
  async stop(): Promise<void> {
    await this.sleep("manual");
  }

  /** Idle alarm: no terminal for IDLE_STOP_MS, so snapshot and stop. */
  override async alarm(): Promise<void> {
    if (this.terminals > 0) return;
    try {
      await this.sleep("auto");
    } catch {
      // Logged by sleep(); try again later (the platform timeout is the backstop).
      await this.ctx.storage.setAlarm(Date.now() + SLEEP_RETRY_MS);
    }
  }

  /** This sandbox's settings, or the owner's defaults until the user changes them. */
  getSettings(defaults: SandboxSettings): SandboxSettings {
    // Settings saved before a field existed get that field's default.
    const merged = {
      ...defaults,
      ...this.ctx.storage.kv.get<SandboxSettings>(SETTINGS_KEY),
    };
    return { ...merged, mcpDisabled: merged.mcpDisabled ?? [] };
  }

  /**
   * Saves settings (validated by the Worker). The network applies live by
   * re-registering the egress intercept; the idle timeout applies to the next
   * idle period; auto-approve and instance size apply on the next start.
   */
  async putSettings(settings: SandboxSettings): Promise<void> {
    this.ctx.storage.kv.put(SETTINGS_KEY, settings);
    const container = this.ctx.container;
    const owner = this.ctx.storage.kv.get<Owner>(OWNER_KEY);
    if (container?.running && owner?.email) {
      // MCP servers stay as launched: agents read them only at start.
      const outbound = this.outbound(
        owner,
        "main",
        settings,
        await this.mcpFor(owner, settings),
      );
      await container.interceptAllOutboundHttp(outbound);
      await container.interceptOutboundHttps("*", outbound);
    }
    if (this.terminals === 0 && container?.running) {
      await this.ctx.storage.setAlarm(
        Date.now() + settings.idleMinutes * 60_000,
      );
    }
  }

  private async settings(): Promise<SandboxSettings> {
    const { defaults } = await this.env.CONFIG.getByName("global").get();
    return this.getSettings(defaults);
  }

  private outbound(
    owner: Owner,
    session: string,
    settings: SandboxSettings,
    mcp: McpLaunchServer[],
  ) {
    return this.ctx.exports.Outbound({
      props: {
        uid: owner.uid,
        email: owner.email,
        agentId: owner.agentId,
        sandboxId: this.ctx.id.toString(),
        session,
        network: settings.network,
        gatewayHost: this.gatewayFor(owner.agentId),
        mcp,
      },
    });
  }

  /** Throws a clear error when GATEWAY_DOMAIN is missing or malformed. */
  private gatewayFor(agentId: string): string {
    const agent = getAgent(agentId);
    if (!agent) throw new Error(`Unknown agent "${agentId}"`);
    return gatewayHost(agent, this.env.GATEWAY_DOMAIN);
  }

  /** This user's ready MCP servers (shared + own, if allowed), minus the sandbox's disabled ones. */
  private async mcpFor(
    owner: Owner,
    settings: SandboxSettings,
  ): Promise<McpLaunchServer[]> {
    const config = this.env.CONFIG.getByName("global");
    const registry = this.env.REGISTRY.getByName(owner.uid);
    const [shared, { mcp }, own, credentials, connected] = await Promise.all([
      config.listMcp(),
      config.get(),
      registry.listMcp(),
      registry.credentials(),
      registry.oauthConnected(),
    ]);
    return launchServers(
      visibleServers(shared, own, mcp.allowUserServers),
      credentials,
      settings.mcpDisabled,
      connected,
    );
  }

  /** Called by the outbound handler for each MCP tools/call (Activity). */
  recordToolCall(record: ToolCallRecord): void {
    const tools = record.tools.join(", ");
    this.event(
      "tool_call",
      `${record.server} · ${tools} · HTTP ${record.status} · ${record.ms} ms`,
    );
  }

  /** The terminal tabs (tmux sessions) of this sandbox. */
  async sessions(): Promise<SessionInfo[]> {
    const container = this.ctx.container;
    return container ? listSessions(container) : [];
  }

  async closeSession(name: string): Promise<void> {
    const container = this.ctx.container;
    if (!container || !SESSION_NAME.test(name)) return;
    await closeSession(container, name);
    this.ctx.storage.kv.delete(modelKey(name));
  }

  /** What tmux last copied (for the terminal's Copy when the browser has no selection). */
  async clipboard(): Promise<string> {
    const container = this.ctx.container;
    return container ? readClipboard(container) : "";
  }

  async labelSession(name: string, label: string): Promise<void> {
    const container = this.ctx.container;
    const clean = label.trim().slice(0, MAX_LABEL_LENGTH);
    if (!container?.running || !SESSION_NAME.test(name) || clean === "") return;
    await setSessionMeta(container, name, { label: clean });
  }

  private get snapshots(): SnapshotStore {
    return {
      list: () =>
        this.ctx.storage.kv.get<SnapshotRecord[]>(SNAPSHOTS_KEY) ?? [],
      save: (records) => {
        this.ctx.storage.kv.put(SNAPSHOTS_KEY, records);
      },
    };
  }

  private image(): string | undefined {
    const owner = this.ctx.storage.kv.get<Owner>(OWNER_KEY);
    const agent = owner ? getAgent(owner.agentId) : undefined;
    return agent ? this.ctx.container?.images[agent.image] : undefined;
  }

  private async sleep(reason: SnapshotRecord["reason"]): Promise<void> {
    const container = this.ctx.container;
    const image = this.image();
    if (!container?.running || !image) return;
    // Optional (off by default); a failed backup is logged and doesn't block sleep.
    if ((await this.settings()).autoBackup) {
      await this.backupNow("auto").catch(() => {});
    }
    try {
      const record = await this.exclusive(() =>
        sleepContainer(container, this.snapshots, {
          reason,
          image,
          now: Date.now(),
        }),
      );
      this.event(
        reason === "auto" ? "slept" : "stopped",
        `Snapshot ${record.id} saved`,
      );
    } catch (error) {
      this.event(
        "snapshot_failed",
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    } finally {
      await this.report();
    }
  }

  private event(type: SandboxEvent["type"], detail?: string): void {
    const entry: SandboxEvent = {
      at: Date.now(),
      type,
      ...(detail ? { detail } : {}),
    };
    this.ctx.storage.kv.put(
      EVENTS_KEY,
      [entry, ...this.events()].slice(0, MAX_EVENTS),
    );
  }

  /** Tells the user's registry (read by the home page) about the current state. */
  private async report(): Promise<void> {
    const owner = this.ctx.storage.kv.get<Owner>(OWNER_KEY);
    if (!owner) return;
    await this.env.REGISTRY.getByName(owner.uid)
      .record(owner.agentId, this.status())
      .catch(() => {});
  }

  private terminalOpened(): void {
    this.terminals += 1;
    void this.ctx.storage.deleteAlarm();
    void this.report();
  }

  private terminalClosed(): void {
    this.terminals -= 1;
    if (this.terminals === 0) {
      void this.settings().then((s) =>
        this.ctx.storage.setAlarm(Date.now() + s.idleMinutes * 60_000),
      );
    }
    void this.report();
  }

  /** Runs each disk-touching operation after the previous one finishes. */
  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.catch(() => {});
    return result;
  }

  override async fetch(request: Request): Promise<Response> {
    const container: ContainerPort | undefined = this.ctx.container;
    if (!container) {
      return jsonError(500, "no_container", "No container is configured");
    }
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return jsonError(426, "upgrade_required", "Expected a WebSocket upgrade");
    }

    const header = (name: string) => request.headers.get(name) ?? "";
    const agent = getAgent(header(SANDBOX_HEADERS.agent));
    const session = header(SANDBOX_HEADERS.session);
    const uid = header(SANDBOX_HEADERS.uid);
    const email = header(SANDBOX_HEADERS.email);
    if (!agent || !SESSION_NAME.test(session) || !uid || !email) {
      return jsonError(400, "bad_request", "Missing sandbox context");
    }
    const owner: Owner = { uid, email, agentId: agent.id };
    this.ctx.storage.kv.put<Owner>(OWNER_KEY, owner);
    // Load everything that can fail before accepting the socket, so a failure
    // is a clear 500 rather than a hanging upgrade.
    let settings: SandboxSettings;
    let mcp: McpLaunchServer[];
    try {
      settings = await this.settings();
      mcp = await this.mcpFor(owner, settings);
      this.gatewayFor(agent.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(
        JSON.stringify({ event: "sandbox_connect_failed", message }),
      );
      return jsonError(
        500,
        "connect_failed",
        `Couldn't prepare the sandbox: ${message}`,
      );
    }
    const requested = header(SANDBOX_HEADERS.model);
    const model = agent.models.some((m) => m.id === requested)
      ? requested
      : defaultModel(agent);

    const [client, server] = Object.values(new WebSocketPair());
    if (!client || !server) {
      return jsonError(500, "socket_failed", "Could not create a WebSocket");
    }
    server.binaryType = "arraybuffer";
    // accept() rather than hibernation: hibernation drops the tmux process handle.
    server.accept();
    this.terminalOpened();
    let counted = true;
    const release = () => {
      if (counted) {
        counted = false;
        this.terminalClosed();
      }
    };
    server.addEventListener("close", release);
    server.addEventListener("error", release);

    const outbound = this.outbound(owner, session, settings, mcp);

    let offered: SnapshotRecord | null = null;
    void runTerminal(
      {
        container,
        socket: wrapWebSocket(server),
        outbound,
        exclusive: (op) => this.exclusive(op),
        restorePoint: (image) => {
          const next = this.ctx.storage.kv.get<NextStart>(NEXT_START_KEY);
          offered = restorePoint(
            this.snapshots.list(),
            image,
            Date.now(),
            next,
          );
          return offered;
        },
        onStarted: (restored, restoreError) => {
          this.ctx.storage.kv.put(LAST_STARTED_KEY, Date.now());
          this.ctx.storage.kv.delete(NEXT_START_KEY);
          if (restored) this.event("restored", `From snapshot ${restored.id}`);
          else if (offered) {
            const reason = restoreError ? ` (${restoreError})` : "";
            this.event(
              "restore_failed",
              `Snapshot ${offered.id} didn't start${reason}; started a clean sandbox instead`,
            );
          } else this.event("started");
          void this.report();
          // Report again when the container stops for any reason (e.g. the backstop timeout).
          void container
            .monitor()
            .catch(() => {})
            .finally(() => {
              void this.report();
            });
        },
        sessionModels: {
          get: (name) => this.ctx.storage.kv.get<string>(modelKey(name)),
          set: (name, value) => {
            this.ctx.storage.kv.put(modelKey(name), value);
          },
        },
      },
      {
        agent,
        launch: {
          model,
          autoApprove: settings.autoApprove,
          mcp: mcp.map((s) => ({ id: s.id, url: s.url })),
          gatewayHost: this.gatewayFor(agent.id),
        },
        instance: settings.instance,
        session,
        kind: header(SANDBOX_HEADERS.kind) === "shell" ? "shell" : "agent",
        cols: Number(header(SANDBOX_HEADERS.cols)) || 80,
        rows: Number(header(SANDBOX_HEADERS.rows)) || 24,
      },
    );

    return new Response(null, { status: 101, webSocket: client });
  }
}
