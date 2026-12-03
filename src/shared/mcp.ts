/** MCP servers: auth "none", per-user "headers", or OAuth 2.1 (per-user tokens). */

export type McpAuth = "none" | "headers" | "oauth";

/** Discovered endpoints plus agentty's client registration for one server (Worker-side only). */
export interface McpOAuthConfig {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  /** RFC 8707 resource indicator sent with authorize and token requests. */
  resource: string;
  scopes: string[];
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  /** Registered via dynamic client registration (vs. entered by the owner). */
  dynamic: boolean;
}

export interface McpServer {
  /** Stable slug, used in agent configs ([a-z0-9-]). */
  id: string;
  name: string;
  /** Streamable HTTP endpoint (https). */
  url: string;
  auth: McpAuth;
  /** For "headers": the header names each user fills in (values are per user). */
  headerNames: string[];
  /** Published by an owner for everyone, or added by one user for themselves. */
  scope: "shared" | "user";
  /** For "oauth": never sent to the browser (see McpServerView). */
  oauth?: McpOAuthConfig;
}

/** A server as one user sees it. Header values, tokens and client secrets are never sent back. */
export interface McpServerView extends Omit<McpServer, "oauth"> {
  /** For "oauth": who the user signs in with. */
  issuer?: string;
  /** Ready to use: no auth, or every header has a value for this user. */
  ready: boolean;
  /** Header names this user has set ("oauth" when signed in to an OAuth server). */
  configured: string[];
  canDelete: boolean;
}

export interface McpListResponse {
  servers: McpServerView[];
  allowUserServers: boolean;
  isOwner: boolean;
}

/** What a sandbox needs at launch for one ready server; headers stay in the Worker. */
export interface McpLaunchServer {
  id: string;
  name: string;
  url: string;
  headers: Record<string, string>;
  /** For OAuth servers the outbound handler fetches a fresh token per request. */
  oauth?: McpOAuthConfig;
}

/** POST /api/mcp/detect */
export interface McpDetectResponse {
  auth: McpAuth;
  issuer?: string;
  /** The authorization server supports dynamic client registration. */
  dynamicRegistration?: boolean;
}

export const MAX_MCP_SERVERS = 20;
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
// The outbound handler owns these; an MCP server can't ask for them.
const RESERVED_HEADER =
  /^(host|content-length|connection|cookie|transfer-encoding|cf-aig-.*|cf-access-.*|cf-connecting-ip|x-forwarded-.*)$/i;

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/** Validates a new server; `blockedHosts` are hosts it may not point at (our app, gateways). */
export function parseMcpServer(
  input: unknown,
  scope: McpServer["scope"],
  blockedHosts: readonly string[],
): Result<Omit<McpServer, "id">> {
  if (!isRecord(input)) return { ok: false, error: "Send a server object" };
  const name = typeof input["name"] === "string" ? input["name"].trim() : "";
  if (name.length < 1 || name.length > 40 || slugify(name) === "") {
    return {
      ok: false,
      error: "Give the server a name (1–40 characters, letters or digits)",
    };
  }
  let url: URL;
  try {
    url = new URL(typeof input["url"] === "string" ? input["url"].trim() : "");
  } catch {
    return {
      ok: false,
      error: "Enter the server's full URL, e.g. https://mcp.example.com/mcp",
    };
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    return {
      ok: false,
      error: "The URL must be https:// without a username or password",
    };
  }
  if (blockedHosts.includes(url.hostname)) {
    return {
      ok: false,
      error: `${url.hostname} can't be used as an MCP server`,
    };
  }
  const auth = input["auth"];
  if (auth !== "none" && auth !== "headers" && auth !== "oauth") {
    return { ok: false, error: 'auth must be "none", "headers" or "oauth"' };
  }
  const namesIn: unknown = input["headerNames"] ?? [];
  const names = Array.isArray(namesIn)
    ? (namesIn as unknown[])
        .filter((n): n is string => typeof n === "string")
        .map((n) => n.trim())
    : [];
  if (auth === "headers") {
    if (names.length === 0 || names.length > 5) {
      return {
        ok: false,
        error: "List 1–5 header names, e.g. Authorization or X-API-Key",
      };
    }
    const bad = names.find(
      (n) => !HEADER_NAME.test(n) || RESERVED_HEADER.test(n),
    );
    if (bad !== undefined)
      return { ok: false, error: `"${bad}" can't be used as a header name` };
  }
  url.hash = "";
  return {
    ok: true,
    value: {
      name,
      url: url.toString(),
      auth,
      headerNames: auth === "headers" ? [...new Set(names)] : [],
      scope,
    },
  };
}

/** Validates header values for a server (strings, no line breaks, sensible length). */
export function parseCredentials(
  input: unknown,
  headerNames: readonly string[],
): Result<Record<string, string>> {
  const values = isRecord(input) ? input["values"] : null;
  if (!isRecord(values))
    return { ok: false, error: 'Send {"values": {"Header": "value"}}' };
  const out: Record<string, string> = {};
  for (const name of headerNames) {
    const v = values[name];
    if (typeof v !== "string" || v.trim() === "") {
      return { ok: false, error: `Enter a value for ${name}` };
    }
    if (v.length > 4096 || /[\r\n]/.test(v)) {
      return {
        ok: false,
        error: `The value for ${name} is too long or has line breaks`,
      };
    }
    out[name] = v.trim();
  }
  return { ok: true, value: out };
}

/** Does this request go to this MCP server (same origin, path under the server's path)? */
export function matchesServer(
  url: URL,
  server: Pick<McpServer, "url">,
): boolean {
  const target = new URL(server.url);
  const base = target.pathname.replace(/\/$/, "");
  return (
    url.origin === target.origin &&
    (url.pathname === target.pathname ||
      url.pathname.startsWith(`${base}/`) ||
      url.pathname === base)
  );
}

/** JSON-RPC "tools/call" names in an MCP request body (single or batch). */
export function toolCalls(body: unknown): string[] {
  const messages: unknown[] = Array.isArray(body) ? body : [body];
  return messages.flatMap((m) => {
    if (!isRecord(m) || m["method"] !== "tools/call") return [];
    const params = m["params"];
    const name = isRecord(params) ? params["name"] : undefined;
    return typeof name === "string" ? [name] : ["(unnamed tool)"];
  });
}
