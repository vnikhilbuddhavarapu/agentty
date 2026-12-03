import { agents, defaultModel, getAgent } from "../agents";
import type { AgentDefinition } from "../agents/types";
import {
  MAX_LABEL_LENGTH,
  type AgentStatus,
  type AgentSummary,
  type AgentsResponse,
  type Me,
  type SandboxStatus,
  type EventsResponse,
  type SandboxEvent,
  type SessionInfo,
  type SessionsResponse,
  type SnapshotRecord,
  type SnapshotsResponse,
} from "../shared/api";
import {
  MAX_MCP_SERVERS,
  parseCredentials,
  parseMcpServer,
  slugify,
  type McpDetectResponse,
  type McpListResponse,
  type McpOAuthConfig,
  type McpServer,
} from "../shared/mcp";
import { SESSION_NAME } from "../shared/protocol";
import {
  authorizeUrl,
  discover,
  exchangeCode,
  pkceChallenge,
  randomToken,
  registerClient,
  type StoredTokens,
} from "./mcp/oauth";
import {
  agentPrefix,
  listBackups,
  ownsKey,
  type BackupRecord,
  type ListBucket,
} from "./backups/backups";
import { configuredMap, toViews, visibleServers } from "./mcp/resolve";
import type { PendingLogin } from "./registry/UserRegistry";
import {
  parseOwnerConfig,
  parseSandboxSettings,
  type ConfigResponse,
  type OwnerConfig,
  type SandboxSettings,
} from "../shared/settings";
import { authenticate, type AuthEnv } from "./auth/identity";
import type { Identity } from "./auth/types";
import { json, jsonError } from "./http";
import { SANDBOX_HEADERS } from "./sandbox/AgentSandbox";

/** Structural subset of DurableObjectNamespace<AgentSandbox>, so tests can fake it. */
export interface SandboxNamespace {
  getByName(name: string): {
    fetch(request: Request): Promise<Response>;
    stop(): Promise<void>;
    sessions(): Promise<SessionInfo[]>;
    closeSession(name: string): Promise<void>;
    labelSession(name: string, label: string): Promise<void>;
    clipboard(): Promise<string>;
    getSettings(defaults: SandboxSettings): Promise<SandboxSettings>;
    putSettings(settings: SandboxSettings): Promise<void>;
    listSnapshots(): Promise<SnapshotsResponse>;
    snapshotNow(): Promise<SnapshotRecord>;
    backupNow(): Promise<BackupRecord>;
    restartAgent(): Promise<void>;
    restoreBackup(key: string): Promise<void>;
    restore(id: string): Promise<void>;
    reset(): Promise<void>;
    events(): Promise<SandboxEvent[]>;
  };
}

/** The per-user registry: latest reported state of each sandbox, by agent id. */
export interface RegistryNamespace {
  getByName(uid: string): {
    list(): Promise<Record<string, SandboxStatus>>;
    listMcp(): Promise<McpServer[]>;
    saveMcp(servers: McpServer[]): Promise<void>;
    setCredentials(
      serverId: string,
      values: Record<string, string>,
    ): Promise<void>;
    clearCredentials(serverId: string): Promise<void>;
    credentialNames(): Promise<Record<string, string[]>>;
    savePending(state: string, pending: PendingLogin): Promise<void>;
    takePending(state: string, now: number): Promise<PendingLogin | null>;
    saveTokens(serverId: string, tokens: StoredTokens): Promise<void>;
    oauthConnected(): Promise<string[]>;
  };
}

export interface ConfigNamespace {
  getByName(name: string): {
    get(): Promise<OwnerConfig>;
    put(config: OwnerConfig): Promise<void>;
    listMcp(): Promise<McpServer[]>;
    saveMcp(servers: McpServer[]): Promise<void>;
  };
}

export interface ApiEnv extends AuthEnv {
  SANDBOX: SandboxNamespace;
  REGISTRY: RegistryNamespace;
  CONFIG: ConfigNamespace;
  OWNER_EMAILS?: string;
  GATEWAY_DOMAIN: string;
  BACKUPS: ListBucket & { delete(keys: string | string[]): Promise<void> };
}

const config = (env: ApiEnv) => env.CONFIG.getByName("global");

export function isOwner(
  identity: Identity,
  env: Pick<ApiEnv, "OWNER_EMAILS">,
): boolean {
  if (identity.source === "dev") return true;
  const owners = (env.OWNER_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return owners.includes(identity.email.toLowerCase());
}

interface Context {
  request: Request;
  url: URL;
  env: ApiEnv;
  identity: Identity;
  params: string[];
}

interface Route {
  method: string;
  pattern: RegExp;
  handler: (ctx: Context) => Response | Promise<Response>;
}

const routes: Route[] = [
  { method: "GET", pattern: /^\/api\/me$/, handler: me },
  { method: "GET", pattern: /^\/api\/agents$/, handler: listAgents },
  {
    method: "GET",
    pattern: /^\/api\/agents\/([a-z0-9-]+)\/ws$/,
    handler: openTerminal,
  },
  {
    method: "POST",
    pattern: /^\/api\/agents\/([a-z0-9-]+)\/stop$/,
    handler: stopSandbox,
  },
  { method: "POST", pattern: /^\/api\/sandboxes\/stop$/, handler: stopAll },
  { method: "GET", pattern: /^\/api\/mcp$/, handler: listMcp },
  { method: "POST", pattern: /^\/api\/mcp\/detect$/, handler: detectMcp },
  {
    method: "GET",
    pattern: /^\/api\/mcp\/oauth\/callback$/,
    handler: oauthCallback,
  },
  {
    method: "GET",
    pattern: /^\/api\/mcp\/([a-z0-9-]{1,40})\/oauth\/start$/,
    handler: oauthStart,
  },
  { method: "POST", pattern: /^\/api\/mcp$/, handler: addMcp },
  {
    method: "DELETE",
    pattern: /^\/api\/mcp\/([a-z0-9-]{1,40})$/,
    handler: removeMcp,
  },
  {
    method: "PUT",
    pattern: /^\/api\/mcp\/([a-z0-9-]{1,40})\/credentials$/,
    handler: putCredentials,
  },
  {
    method: "DELETE",
    pattern: /^\/api\/mcp\/([a-z0-9-]{1,40})\/credentials$/,
    handler: clearCredentials,
  },
  { method: "GET", pattern: /^\/api\/config$/, handler: getConfig },
  { method: "PUT", pattern: /^\/api\/config$/, handler: putConfig },
  {
    method: "GET",
    pattern: /^\/api\/agents\/([a-z0-9-]+)\/settings$/,
    handler: getSettings,
  },
  {
    method: "PUT",
    pattern: /^\/api\/agents\/([a-z0-9-]+)\/settings$/,
    handler: putSettings,
  },
  {
    method: "GET",
    pattern: /^\/api\/agents\/([a-z0-9-]+)\/sessions$/,
    handler: listSessions,
  },
  {
    method: "DELETE",
    pattern: /^\/api\/agents\/([a-z0-9-]+)\/sessions\/([a-z0-9-]+)$/,
    handler: closeSession,
  },
  {
    method: "PATCH",
    pattern: /^\/api\/agents\/([a-z0-9-]+)\/sessions\/([a-z0-9-]+)$/,
    handler: labelSession,
  },
  {
    method: "GET",
    pattern: /^\/api\/agents\/([a-z0-9-]+)\/clipboard$/,
    handler: (ctx) =>
      withSandbox(ctx, async (s) => json({ text: await s.clipboard() })),
  },
  {
    method: "GET",
    pattern: /^\/api\/agents\/([a-z0-9-]+)\/snapshots$/,
    handler: (ctx) =>
      withSandbox(ctx, async (s) => json(await s.listSnapshots())),
  },
  {
    method: "POST",
    pattern: /^\/api\/agents\/([a-z0-9-]+)\/restart$/,
    handler: (ctx) =>
      withSandbox(ctx, async (s) => {
        await s.restartAgent();
        return json({ restarted: true });
      }),
  },
  {
    method: "GET",
    pattern: /^\/api\/agents\/([a-z0-9-]+)\/backups$/,
    handler: listOwnBackups,
  },
  {
    method: "POST",
    pattern: /^\/api\/agents\/([a-z0-9-]+)\/backups$/,
    handler: (ctx) => withSandbox(ctx, async (s) => json(await s.backupNow())),
  },
  {
    method: "POST",
    pattern: /^\/api\/agents\/([a-z0-9-]+)\/backups\/restore$/,
    handler: restoreOwnBackup,
  },
  {
    method: "DELETE",
    pattern: /^\/api\/agents\/([a-z0-9-]+)\/backups$/,
    handler: deleteOwnBackup,
  },
  {
    method: "GET",
    pattern: /^\/api\/admin\/backups$/,
    handler: adminListBackups,
  },
  {
    method: "DELETE",
    pattern: /^\/api\/admin\/backups$/,
    handler: adminDeleteBackup,
  },
  {
    method: "POST",
    pattern: /^\/api\/agents\/([a-z0-9-]+)\/snapshots$/,
    handler: (ctx) =>
      withSandbox(ctx, async (s) => json(await s.snapshotNow())),
  },
  {
    method: "POST",
    pattern:
      /^\/api\/agents\/([a-z0-9-]+)\/snapshots\/([A-Za-z0-9._-]{1,128})\/restore$/,
    handler: (ctx) =>
      withSandbox(ctx, async (s) => {
        await s.restore(ctx.params[1] ?? "");
        return json({ restoring: ctx.params[1] });
      }),
  },
  {
    method: "POST",
    pattern: /^\/api\/agents\/([a-z0-9-]+)\/reset$/,
    handler: (ctx) =>
      withSandbox(ctx, async (s) => {
        await s.reset();
        return json({ reset: true });
      }),
  },
  {
    method: "GET",
    pattern: /^\/api\/agents\/([a-z0-9-]+)\/events$/,
    handler: (ctx) =>
      withSandbox(ctx, async (s) => {
        const body: EventsResponse = { events: await s.events() };
        return json(body);
      }),
  },
];

/** State-changing requests must come from the app itself (CSRF guard). */
function sameOrigin(request: Request, env: ApiEnv): boolean {
  return request.headers.get("origin") === new URL(env.APP_ORIGIN).origin;
}

/** Durable Object name. Comes only from the verified identity, never the URL. */
export function sandboxName(uid: string, agentId: string): string {
  return `${uid}:${agentId}`;
}

export async function handleApi(
  request: Request,
  env: ApiEnv,
): Promise<Response> {
  const auth = await authenticate(request, env);
  if (!auth.ok) {
    return jsonError(auth.status, auth.code, auth.message);
  }

  const url = new URL(request.url);
  const matches = routes.filter((r) => r.pattern.test(url.pathname));
  if (matches.length === 0) {
    return jsonError(404, "not_found", `No route for ${url.pathname}`);
  }
  const route = matches.find((r) => r.method === request.method);
  if (!route) {
    return jsonError(
      405,
      "method_not_allowed",
      `${request.method} not allowed`,
    );
  }
  if (request.method !== "GET" && !sameOrigin(request, env)) {
    return jsonError(403, "bad_origin", "Origin not allowed");
  }
  const params = route.pattern.exec(url.pathname)?.slice(1) ?? [];
  return route.handler({ request, url, env, identity: auth.identity, params });
}

function me({ identity, env }: Context): Response {
  const body: Me = {
    email: identity.email,
    uid: identity.uid,
    name: identity.name,
    authSource: identity.source,
    isOwner: isOwner(identity, env),
  };
  return json(body);
}

/** Hosts an MCP server may not use: this app and the AI gateways (they have their own handling). */
function blockedMcpHosts(env: ApiEnv): string[] {
  return [
    new URL(env.APP_ORIGIN).hostname,
    ...agents.map((a) => `${a.gateway.subdomain}.${env.GATEWAY_DOMAIN}`),
  ];
}

async function mcpState({ env, identity }: Context) {
  const registry = env.REGISTRY.getByName(identity.uid);
  const [shared, own, owner, names, connected] = await Promise.all([
    config(env).listMcp(),
    registry.listMcp(),
    config(env).get(),
    registry.credentialNames(),
    registry.oauthConnected(),
  ]);
  return {
    registry,
    shared,
    own,
    owner,
    configured: configuredMap(names, connected),
  };
}

async function listMcp(ctx: Context): Promise<Response> {
  const { shared, own, owner, configured } = await mcpState(ctx);
  const owns = isOwner(ctx.identity, ctx.env);
  const body: McpListResponse = {
    servers: toViews(
      visibleServers(shared, own, owner.mcp.allowUserServers),
      configured,
      {
        isOwner: owns,
      },
    ),
    allowUserServers: owner.mcp.allowUserServers,
    isOwner: owns,
  };
  return json(body);
}

/** Owners publish for everyone ("shared"); users add their own when the owner allows it. */
async function addMcp(ctx: Context): Promise<Response> {
  const { env, identity, request } = ctx;
  const body: unknown = await request.json().catch(() => null);
  const wantsShared =
    typeof body === "object" &&
    body !== null &&
    "scope" in body &&
    body.scope === "shared";
  const { registry, shared, own, owner } = await mcpState(ctx);
  if (wantsShared && !isOwner(identity, env)) {
    return jsonError(
      403,
      "not_owner",
      "Only owners can publish servers for everyone",
    );
  }
  if (!wantsShared && !owner.mcp.allowUserServers) {
    return jsonError(
      403,
      "user_servers_off",
      "The owner has turned off user-added MCP servers",
    );
  }
  const parsed = parseMcpServer(
    body,
    wantsShared ? "shared" : "user",
    blockedMcpHosts(env),
  );
  if (!parsed.ok) return jsonError(400, "bad_server", parsed.error);
  if (parsed.value.auth === "oauth") {
    const oauth = await setUpOAuth(parsed.value.url, body, env).catch(
      (error: unknown) =>
        error instanceof Error ? error.message : String(error),
    );
    if (typeof oauth === "string")
      return jsonError(400, "oauth_setup_failed", oauth);
    parsed.value.oauth = oauth;
  }
  const list = wantsShared ? shared : own;
  if (list.length >= MAX_MCP_SERVERS) {
    return jsonError(400, "too_many", `At most ${MAX_MCP_SERVERS} servers`);
  }
  const taken = new Set([...shared, ...own].map((s) => s.id));
  const base = slugify(parsed.value.name);
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
  const server: McpServer = { id, ...parsed.value };
  if (wantsShared) await config(env).saveMcp([...shared, server]);
  else await registry.saveMcp([...own, server]);
  return json(server);
}

const callbackUrl = (env: ApiEnv) =>
  `${new URL(env.APP_ORIGIN).origin}/api/mcp/oauth/callback`;

function stringField(obj: unknown, key: string): string {
  if (typeof obj !== "object" || obj === null) return "";
  const value: unknown = Object.getOwnPropertyDescriptor(obj, key)?.value;
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Discovers the server's authorization server, then registers agentty as a
 * public client (DCR), or uses the client ID/secret sent as `oauthClient`
 * for servers without registration.
 */
async function setUpOAuth(
  url: string,
  body: unknown,
  env: ApiEnv,
): Promise<McpOAuthConfig> {
  const found = await discover(url, (req) => fetch(req));
  if (
    found.auth !== "oauth" ||
    !found.issuer ||
    !found.authorizationEndpoint ||
    !found.tokenEndpoint
  ) {
    throw new Error(
      "This server doesn't advertise OAuth. Choose None or Headers instead.",
    );
  }
  const manual: unknown =
    typeof body === "object" && body !== null && "oauthClient" in body
      ? body.oauthClient
      : null;
  const manualId = stringField(manual, "clientId");
  const manualSecret = stringField(manual, "clientSecret");
  const redirectUri = callbackUrl(env);
  let client: { clientId: string; clientSecret?: string };
  if (manualId) {
    client = {
      clientId: manualId,
      ...(manualSecret ? { clientSecret: manualSecret } : {}),
    };
  } else if (found.registrationEndpoint) {
    client = await registerClient(
      found.registrationEndpoint,
      redirectUri,
      (req) => fetch(req),
    );
  } else {
    throw new Error(
      `This server doesn't support dynamic client registration. Register an OAuth app with redirect URL ${redirectUri} and enter its client ID.`,
    );
  }
  return {
    issuer: found.issuer,
    authorizationEndpoint: found.authorizationEndpoint,
    tokenEndpoint: found.tokenEndpoint,
    resource: found.resource ?? url,
    scopes: found.scopes ?? [],
    redirectUri,
    dynamic: !manualId,
    ...client,
  };
}

async function detectMcp({ request, env }: Context): Promise<Response> {
  const body: unknown = await request.json().catch(() => null);
  const parsed = parseMcpServer(
    { name: "probe", auth: "none", url: stringField(body, "url") },
    "user",
    blockedMcpHosts(env),
  );
  if (!parsed.ok) return jsonError(400, "bad_server", parsed.error);
  try {
    const found = await discover(parsed.value.url, (req) => fetch(req));
    const result: McpDetectResponse = {
      auth: found.auth,
      ...(found.issuer ? { issuer: found.issuer } : {}),
      ...(found.auth === "oauth"
        ? { dynamicRegistration: Boolean(found.registrationEndpoint) }
        : {}),
    };
    return json(result);
  } catch (error) {
    return jsonError(
      400,
      "detect_failed",
      error instanceof Error ? error.message : "Couldn't reach the server",
    );
  }
}

const escapeHtml = (t: string) =>
  t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A small page for the sign-in tab; closes itself on success. */
function page(status: number, title: string, message: string): Response {
  const close =
    status === 200
      ? "<script>setTimeout(()=>window.close(),1500)</script>"
      : "";
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>${escapeHtml(title)}</title><body style="font-family:system-ui;padding:3rem;max-width:32rem;margin:auto"><h1 style="font-size:1.25rem">${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>${close}</body>`,
    {
      status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    },
  );
}

/** Starts sign-in: PKCE + single-use state stored for this user, then redirect to the server's login. */
async function oauthStart(ctx: Context): Promise<Response> {
  const { registry, shared, own, owner } = await mcpState(ctx);
  const server = visibleServers(shared, own, owner.mcp.allowUserServers).find(
    (s) => s.id === ctx.params[0],
  );
  if (!server?.oauth)
    return page(404, "Unknown server", "This MCP server doesn't use OAuth.");
  const verifier = randomToken(48);
  const state = randomToken();
  await registry.savePending(state, {
    serverId: server.id,
    verifier,
    createdAt: Date.now(),
  });
  const location = authorizeUrl(server.oauth, {
    state,
    challenge: await pkceChallenge(verifier),
  });
  return new Response(null, {
    status: 302,
    headers: { location, "cache-control": "no-store" },
  });
}

/**
 * The server's redirect back. The state must belong to *this* signed-in user
 * (it's looked up in their own store) and is single-use, so a forged or
 * replayed callback can't attach tokens to anyone.
 */
async function oauthCallback(ctx: Context): Promise<Response> {
  const { url } = ctx;
  const state = url.searchParams.get("state") ?? "";
  const registry = ctx.env.REGISTRY.getByName(ctx.identity.uid);
  const pending = state ? await registry.takePending(state, Date.now()) : null;
  if (!pending) {
    return page(
      400,
      "Sign-in expired",
      "Start the sign-in again from agentty → Connections.",
    );
  }
  const error = url.searchParams.get("error");
  if (error) {
    return page(
      400,
      "Sign-in cancelled",
      url.searchParams.get("error_description") ?? error,
    );
  }
  const { shared, own, owner } = await mcpState(ctx);
  const server = visibleServers(shared, own, owner.mcp.allowUserServers).find(
    (s) => s.id === pending.serverId,
  );
  const code = url.searchParams.get("code");
  if (!server?.oauth || !code)
    return page(400, "Sign-in failed", "The server didn't return a code.");
  try {
    const tokens = await exchangeCode(
      server.oauth,
      code,
      pending.verifier,
      (req) => fetch(req),
      Date.now(),
    );
    await registry.saveTokens(server.id, tokens);
  } catch (e) {
    return page(
      400,
      "Sign-in failed",
      e instanceof Error ? e.message : "Token exchange failed",
    );
  }
  return page(
    200,
    `Connected to ${server.name}`,
    "You can close this tab. Restart the agent to use it.",
  );
}

async function removeMcp(ctx: Context): Promise<Response> {
  const id = ctx.params[0] ?? "";
  const { registry, shared, own } = await mcpState(ctx);
  if (own.some((s) => s.id === id)) {
    await registry.saveMcp(own.filter((s) => s.id !== id));
  } else if (shared.some((s) => s.id === id)) {
    if (!isOwner(ctx.identity, ctx.env)) {
      return jsonError(
        403,
        "not_owner",
        "Only owners can remove shared servers",
      );
    }
    await config(ctx.env).saveMcp(shared.filter((s) => s.id !== id));
  } else {
    return jsonError(404, "unknown_server", "No such MCP server");
  }
  await registry.clearCredentials(id);
  return json({ removed: id });
}

/** Header values are per user, write-only from the browser's point of view. */
async function putCredentials(ctx: Context): Promise<Response> {
  const id = ctx.params[0] ?? "";
  const { registry, shared, own, owner } = await mcpState(ctx);
  const server = visibleServers(shared, own, owner.mcp.allowUserServers).find(
    (s) => s.id === id,
  );
  if (!server) return jsonError(404, "unknown_server", "No such MCP server");
  if (server.auth !== "headers") {
    return jsonError(
      400,
      "no_credentials",
      "This server doesn't take header credentials",
    );
  }
  const parsed = parseCredentials(
    await ctx.request.json().catch(() => null),
    server.headerNames,
  );
  if (!parsed.ok) return jsonError(400, "bad_credentials", parsed.error);
  await registry.setCredentials(id, parsed.value);
  return json({ configured: Object.keys(parsed.value) });
}

async function clearCredentials(ctx: Context): Promise<Response> {
  await ctx.env.REGISTRY.getByName(ctx.identity.uid).clearCredentials(
    ctx.params[0] ?? "",
  );
  return json({ cleared: ctx.params[0] });
}

/** Everyone can read the config (the UI needs limits and defaults); only owners can change it. */
async function getConfig({ env }: Context): Promise<Response> {
  const body: ConfigResponse = {
    config: await config(env).get(),
    catalog: agents.map((a) => ({
      id: a.id,
      displayName: a.displayName,
      models: a.models.map((m) => ({ id: m.id, label: m.label })),
    })),
  };
  return json(body);
}

async function putConfig({
  env,
  identity,
  request,
}: Context): Promise<Response> {
  if (!isOwner(identity, env)) {
    return jsonError(403, "not_owner", "Only owners can change these settings");
  }
  const body: unknown = await request.json().catch(() => null);
  const parsed = parseOwnerConfig(
    body,
    Object.fromEntries(agents.map((a) => [a.id, a.models.map((m) => m.id)])),
  );
  if (!parsed.ok) return jsonError(400, "bad_config", parsed.error);
  await config(env).put(parsed.value);
  return json(parsed.value);
}

async function getSettings(ctx: Context): Promise<Response> {
  const { defaults } = await config(ctx.env).get();
  return withSandbox(ctx, async (s) => json(await s.getSettings(defaults)));
}

async function putSettings(ctx: Context): Promise<Response> {
  const { limits } = await config(ctx.env).get();
  const body: unknown = await ctx.request.json().catch(() => null);
  const parsed = parseSandboxSettings(body, limits);
  if (!parsed.ok) return jsonError(400, "bad_settings", parsed.error);
  return withSandbox(ctx, async (s) => {
    await s.putSettings(parsed.value);
    return json(parsed.value);
  });
}

export function cardStatus(status: SandboxStatus): AgentStatus {
  if (status.running) return status.terminals > 0 ? "active" : "idle";
  if (status.lastSnapshotAt !== null) return "sleeping";
  return status.lastStartedAt === null ? "not_started" : "stopped";
}

const NEVER_STARTED: SandboxStatus = {
  running: false,
  terminals: 0,
  lastStartedAt: null,
  model: null,
  lastSnapshotAt: null,
};

/** The agent's models as the owner configured them (enabled subset and default). */
export function offeredModels(
  agent: AgentDefinition,
  policy: OwnerConfig["models"][string] | undefined,
): { models: AgentDefinition["models"]; defaultModel: string } {
  if (!policy)
    return { models: agent.models, defaultModel: defaultModel(agent) };
  const models = agent.models
    .filter((m) => policy.enabled.includes(m.id))
    .map((m) =>
      m.id === policy.default
        ? { id: m.id, label: m.label, default: true }
        : { id: m.id, label: m.label },
    );
  return models.length > 0
    ? { models, defaultModel: policy.default }
    : { models: agent.models, defaultModel: defaultModel(agent) };
}

function toSummary(
  agent: AgentDefinition,
  status: AgentStatus,
  { model, lastSnapshotAt }: Pick<SandboxStatus, "model" | "lastSnapshotAt">,
  policy?: OwnerConfig["models"][string],
): AgentSummary {
  const offered = offeredModels(agent, policy);
  return {
    id: agent.id,
    displayName: agent.displayName,
    description: agent.description,
    accentColor: agent.accentColor,
    models: offered.models,
    defaultModel: offered.defaultModel,
    currentModel:
      model !== null && agent.models.some((m) => m.id === model) ? model : null,
    status,
    lastSnapshotAt,
  };
}

/** Reads the user's registry only: waking sandboxes here would delay their idle stop. */
async function listAgents({ env, identity }: Context): Promise<Response> {
  const [registry, owner] = await Promise.all([
    env.REGISTRY.getByName(identity.uid)
      .list()
      .catch(() => null),
    config(env).get(),
  ]);
  const body: AgentsResponse = {
    agents: agents.map((agent) => {
      const policy = owner.models[agent.id];
      if (!registry) return toSummary(agent, "error", NEVER_STARTED, policy);
      const status = registry[agent.id] ?? NEVER_STARTED;
      return toSummary(agent, cardStatus(status), status, policy);
    }),
  };
  return json(body);
}

async function stopSandbox({
  env,
  identity,
  params,
}: Context): Promise<Response> {
  const agent = getAgent(params[0] ?? "");
  if (!agent) {
    return jsonError(404, "unknown_agent", "Unknown agent");
  }
  await env.SANDBOX.getByName(sandboxName(identity.uid, agent.id)).stop();
  return json({ stopped: [agent.id] });
}

/** The caller's own sandbox for an agent in the URL, or null if unknown. */
function ownSandbox({ env, identity, params }: Context) {
  const agent = getAgent(params[0] ?? "");
  return agent
    ? env.SANDBOX.getByName(sandboxName(identity.uid, agent.id))
    : null;
}

/** The caller's backups for one agent; the prefix comes from the verified identity. */
async function listOwnBackups(ctx: Context): Promise<Response> {
  const agent = getAgent(ctx.params[0] ?? "");
  if (!agent) return jsonError(404, "unknown_agent", "No such agent");
  return json({
    backups: await listBackups(
      ctx.env.BACKUPS,
      agentPrefix(ctx.identity.uid, agent.id),
    ),
  });
}

async function backupKeyFrom(ctx: Context): Promise<string> {
  const body: unknown =
    ctx.request.method === "DELETE"
      ? null
      : await ctx.request.json().catch(() => null);
  const fromBody =
    typeof body === "object" && body !== null && "key" in body
      ? body.key
      : null;
  const key =
    typeof fromBody === "string"
      ? fromBody
      : (ctx.url.searchParams.get("key") ?? "");
  return key;
}

async function restoreOwnBackup(ctx: Context): Promise<Response> {
  const agentId = ctx.params[0] ?? "";
  const key = await backupKeyFrom(ctx);
  if (!ownsKey(ctx.identity.uid, key, agentId))
    return jsonError(404, "unknown_backup", "No such backup");
  return withSandbox(ctx, async (s) => {
    await s.restoreBackup(key);
    return json({ restored: key });
  });
}

async function deleteOwnBackup(ctx: Context): Promise<Response> {
  const key = await backupKeyFrom(ctx);
  if (!ownsKey(ctx.identity.uid, key, ctx.params[0] ?? "")) {
    return jsonError(404, "unknown_backup", "No such backup");
  }
  await ctx.env.BACKUPS.delete(key);
  return json({ deleted: key });
}

/** Owners: every user's backups (email and agent from object metadata). */
async function adminListBackups(ctx: Context): Promise<Response> {
  if (!isOwner(ctx.identity, ctx.env)) {
    return jsonError(403, "not_owner", "Only owners can manage all backups");
  }
  return json({ backups: await listBackups(ctx.env.BACKUPS, "users/") });
}

async function adminDeleteBackup(ctx: Context): Promise<Response> {
  if (!isOwner(ctx.identity, ctx.env)) {
    return jsonError(403, "not_owner", "Only owners can manage all backups");
  }
  const key = await backupKeyFrom(ctx);
  if (
    !/^users\/[A-Za-z0-9:_-]{1,128}\/[a-z0-9-]{1,40}\/[0-9TZ-]+\.tar\.gz$/.test(
      key,
    )
  ) {
    return jsonError(400, "bad_key", "Not a backup key");
  }
  await ctx.env.BACKUPS.delete(key);
  return json({ deleted: key });
}

/**
 * Runs an action on the caller's own sandbox. A refused action (e.g. snapshot
 * while stopped) comes back as 409 with the sandbox's reason.
 */
async function withSandbox(
  ctx: Context,
  action: (
    sandbox: ReturnType<SandboxNamespace["getByName"]>,
  ) => Promise<Response>,
): Promise<Response> {
  const sandbox = ownSandbox(ctx);
  if (!sandbox) return jsonError(404, "unknown_agent", "Unknown agent");
  try {
    return await action(sandbox);
  } catch (error) {
    return jsonError(
      409,
      "refused",
      error instanceof Error ? error.message : "Action failed",
    );
  }
}

async function listSessions(ctx: Context): Promise<Response> {
  const sandbox = ownSandbox(ctx);
  if (!sandbox) return jsonError(404, "unknown_agent", "Unknown agent");
  const body: SessionsResponse = { sessions: await sandbox.sessions() };
  return json(body);
}

async function closeSession(ctx: Context): Promise<Response> {
  const sandbox = ownSandbox(ctx);
  const name = ctx.params[1] ?? "";
  if (!sandbox) return jsonError(404, "unknown_agent", "Unknown agent");
  if (!SESSION_NAME.test(name)) {
    return jsonError(400, "bad_session", "Invalid session name");
  }
  await sandbox.closeSession(name);
  return json({ closed: name });
}

async function labelSession(ctx: Context): Promise<Response> {
  const sandbox = ownSandbox(ctx);
  const name = ctx.params[1] ?? "";
  if (!sandbox) return jsonError(404, "unknown_agent", "Unknown agent");
  const body: unknown = await ctx.request.json().catch(() => null);
  const label =
    typeof body === "object" && body !== null && "label" in body
      ? body.label
      : null;
  if (
    !SESSION_NAME.test(name) ||
    typeof label !== "string" ||
    label.trim() === "" ||
    label.length > MAX_LABEL_LENGTH
  ) {
    return jsonError(400, "bad_request", 'Send {"label": "..."} (1-40 chars)');
  }
  await sandbox.labelSession(name, label);
  return json({ name, label: label.trim() });
}

async function stopAll({ env, identity }: Context): Promise<Response> {
  await Promise.all(
    agents.map((agent) =>
      env.SANDBOX.getByName(sandboxName(identity.uid, agent.id)).stop(),
    ),
  );
  return json({ stopped: agents.map((a) => a.id) });
}

function openTerminal({
  request,
  url,
  env,
  identity,
  params,
}: Context): Promise<Response> | Response {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return jsonError(426, "upgrade_required", "Expected a WebSocket upgrade");
  }
  // Browsers always send Origin on WebSocket upgrades; reject cross-site ones.
  if (request.headers.get("origin") !== new URL(env.APP_ORIGIN).origin) {
    return jsonError(403, "bad_origin", "Origin not allowed");
  }
  const agent = getAgent(params[0] ?? "");
  if (!agent) {
    return jsonError(404, "unknown_agent", "Unknown agent");
  }
  const session = url.searchParams.get("session") ?? "main";
  if (!SESSION_NAME.test(session)) {
    return jsonError(400, "bad_session", "Invalid session name");
  }

  // Only these headers reach the Durable Object; client headers are dropped.
  const headers = new Headers({
    upgrade: "websocket",
    [SANDBOX_HEADERS.uid]: identity.uid,
    [SANDBOX_HEADERS.email]: identity.email,
    [SANDBOX_HEADERS.agent]: agent.id,
    [SANDBOX_HEADERS.model]: url.searchParams.get("model") ?? "",
    [SANDBOX_HEADERS.session]: session,
    [SANDBOX_HEADERS.kind]:
      url.searchParams.get("kind") === "shell" ? "shell" : "agent",
    [SANDBOX_HEADERS.cols]: url.searchParams.get("cols") ?? "",
    [SANDBOX_HEADERS.rows]: url.searchParams.get("rows") ?? "",
  });
  const stub = env.SANDBOX.getByName(sandboxName(identity.uid, agent.id));
  return stub.fetch(new Request("https://sandbox/terminal", { headers }));
}
