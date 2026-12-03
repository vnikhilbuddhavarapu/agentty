import { DurableObject } from "cloudflare:workers";
import type { McpOAuthConfig, McpServer } from "../../shared/mcp";
import { needsRefresh, refreshTokens, type StoredTokens } from "../mcp/oauth";
import type { SandboxStatus } from "../../shared/api";

const PREFIX = "sandbox:";
const MCP_KEY = "mcpServers";
const CREDENTIALS_PREFIX = "mcpCredentials:";
const TOKENS_PREFIX = "mcpTokens:";
const PENDING_PREFIX = "oauthPending:";
const PENDING_TTL_MS = 10 * 60 * 1000;

export interface PendingLogin {
  serverId: string;
  verifier: string;
  createdAt: number;
}

export interface RegistryEntry extends SandboxStatus {
  updatedAt: number;
}

/**
 * One per user (named by the Access uid): the latest reported state of each of
 * their sandboxes, plus their own MCP servers and their MCP header values.
 * The home page reads this instead of waking every sandbox, which would count
 * as activity and delay its idle stop. Durable Object storage is encrypted at
 * rest; header values are never returned to the browser.
 */
export class UserRegistry extends DurableObject<Env> {
  record(agentId: string, status: SandboxStatus): void {
    const entry: RegistryEntry = { ...status, updatedAt: Date.now() };
    this.ctx.storage.kv.put(`${PREFIX}${agentId}`, entry);
  }

  list(): Record<string, RegistryEntry> {
    return Object.fromEntries(
      [...this.ctx.storage.kv.list<RegistryEntry>({ prefix: PREFIX })].map(
        ([key, entry]) => [key.slice(PREFIX.length), entry],
      ),
    );
  }

  listMcp(): McpServer[] {
    return this.ctx.storage.kv.get<McpServer[]>(MCP_KEY) ?? [];
  }

  saveMcp(servers: McpServer[]): void {
    this.ctx.storage.kv.put(MCP_KEY, servers);
  }

  setCredentials(serverId: string, values: Record<string, string>): void {
    this.ctx.storage.kv.put(`${CREDENTIALS_PREFIX}${serverId}`, values);
  }

  /** Disconnect: forgets header values and OAuth tokens for the server. */
  clearCredentials(serverId: string): void {
    this.ctx.storage.kv.delete(`${CREDENTIALS_PREFIX}${serverId}`);
    this.ctx.storage.kv.delete(`${TOKENS_PREFIX}${serverId}`);
  }

  /** A login in progress, keyed by its single-use `state` (bound to this user by construction). */
  savePending(state: string, pending: PendingLogin): void {
    this.ctx.storage.kv.put(`${PENDING_PREFIX}${state}`, pending);
  }

  /** Returns and deletes the pending login; null if unknown or older than 10 minutes. */
  takePending(state: string, now: number): PendingLogin | null {
    const key = `${PENDING_PREFIX}${state}`;
    const pending = this.ctx.storage.kv.get<PendingLogin>(key);
    this.ctx.storage.kv.delete(key);
    return pending && now - pending.createdAt < PENDING_TTL_MS ? pending : null;
  }

  saveTokens(serverId: string, tokens: StoredTokens): void {
    this.ctx.storage.kv.put(`${TOKENS_PREFIX}${serverId}`, tokens);
  }

  /** OAuth servers this user is signed in to. */
  oauthConnected(): string[] {
    return [...this.ctx.storage.kv.list({ prefix: TOKENS_PREFIX })].map(
      ([key]) => key.slice(TOKENS_PREFIX.length),
    );
  }

  /**
   * A valid access token for the server, refreshing it first if it is about
   * to expire. A failed refresh signs the user out of that server (null).
   */
  async accessToken(
    serverId: string,
    cfg: McpOAuthConfig,
  ): Promise<string | null> {
    const key = `${TOKENS_PREFIX}${serverId}`;
    const tokens = this.ctx.storage.kv.get<StoredTokens>(key);
    if (!tokens) return null;
    if (!needsRefresh(tokens, Date.now())) return tokens.accessToken;
    try {
      const next = await refreshTokens(
        cfg,
        tokens,
        (req) => fetch(req),
        Date.now(),
      );
      this.ctx.storage.kv.put(key, next);
      return next.accessToken;
    } catch {
      this.ctx.storage.kv.delete(key);
      return null;
    }
  }

  /** Header names set per server (never the values). */
  credentialNames(): Record<string, string[]> {
    return Object.fromEntries(
      [
        ...this.ctx.storage.kv.list<Record<string, string>>({
          prefix: CREDENTIALS_PREFIX,
        }),
      ].map(([key, values]) => [
        key.slice(CREDENTIALS_PREFIX.length),
        Object.keys(values),
      ]),
    );
  }

  /** Values for launching a sandbox; only ever called from the Worker side. */
  credentials(): Record<string, Record<string, string>> {
    return Object.fromEntries(
      [
        ...this.ctx.storage.kv.list<Record<string, string>>({
          prefix: CREDENTIALS_PREFIX,
        }),
      ].map(([key, values]) => [key.slice(CREDENTIALS_PREFIX.length), values]),
    );
  }
}
