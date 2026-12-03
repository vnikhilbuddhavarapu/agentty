import type { McpOAuthConfig } from "../../shared/mcp";

/** MCP authorization (OAuth 2.1): discovery (RFC 9728, RFC 8414), DCR (RFC 7591), PKCE, resource indicators (RFC 8707). */

export type Fetcher = (input: Request) => Promise<Response>;

export interface StoredTokens {
  accessToken: string;
  refreshToken?: string;
  /** Epoch ms; null when the server didn't say. */
  expiresAt: number | null;
}

export interface Discovery {
  auth: "none" | "headers" | "oauth";
  issuer?: string;
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
  registrationEndpoint?: string;
  resource?: string;
  scopes?: string[];
}

const TIMEOUT_MS = 10_000;
const REFRESH_MARGIN_MS = 60_000;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const httpsUrl = (v: unknown): string | undefined => {
  if (typeof v !== "string") return undefined;
  try {
    return new URL(v).protocol === "https:" ? v : undefined;
  } catch {
    return undefined;
  }
};

/** `resource_metadata="…"` from a WWW-Authenticate header (RFC 9728 §5.1). */
export function resourceMetadataFrom(header: string | null): string | null {
  const match = header ? /resource_metadata="([^"]+)"/i.exec(header) : null;
  return match?.[1] ?? null;
}

/** Well-known protected-resource metadata URLs to try, path-specific first. */
export function protectedResourceUrls(serverUrl: string): string[] {
  const url = new URL(serverUrl);
  const path = url.pathname.replace(/\/$/, "");
  return [
    ...(path
      ? [`${url.origin}/.well-known/oauth-protected-resource${path}`]
      : []),
    `${url.origin}/.well-known/oauth-protected-resource`,
  ];
}

/** Authorization-server metadata URLs to try (RFC 8414 path insertion, then OIDC). */
export function authServerUrls(issuer: string): string[] {
  const url = new URL(issuer);
  const path = url.pathname.replace(/\/$/, "");
  return [
    `${url.origin}/.well-known/oauth-authorization-server${path}`,
    `${url.origin}/.well-known/openid-configuration${path}`,
    ...(path ? [`${url.origin}${path}/.well-known/openid-configuration`] : []),
  ];
}

async function getJson(
  url: string,
  fetcher: Fetcher,
): Promise<Record<string, unknown> | null> {
  const response = await fetcher(
    new Request(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }),
  ).catch(() => null);
  if (!response?.ok) return null;
  const body: unknown = await response.json().catch(() => null);
  return isRecord(body) ? body : null;
}

async function firstJson(urls: string[], fetcher: Fetcher) {
  for (const url of urls) {
    // Sequential on purpose: stop at the first document that exists.
    // eslint-disable-next-line no-await-in-loop
    const body = await getJson(url, fetcher);
    if (body) return body;
  }
  return null;
}

/**
 * Probes an MCP server: 2xx without credentials means public; a 401 with OAuth
 * metadata means OAuth; any other 401/403 means header credentials.
 */
export async function discover(
  serverUrl: string,
  fetcher: Fetcher,
): Promise<Discovery> {
  const probe = await fetcher(
    new Request(serverUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "agentty", version: "1" },
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }),
  );
  if (probe.ok) return { auth: "none" };
  if (probe.status !== 401 && probe.status !== 403) {
    throw new Error(
      `The server answered HTTP ${probe.status}; is this an MCP endpoint?`,
    );
  }
  const hinted = resourceMetadataFrom(probe.headers.get("www-authenticate"));
  const prm = await firstJson(
    hinted ? [hinted] : protectedResourceUrls(serverUrl),
    fetcher,
  );
  const servers = prm?.["authorization_servers"];
  const issuer = Array.isArray(servers) ? httpsUrl(servers[0]) : undefined;
  if (!prm || !issuer) return { auth: "headers" };

  const as = await firstJson(authServerUrls(issuer), fetcher);
  const authorizationEndpoint = httpsUrl(as?.["authorization_endpoint"]);
  const tokenEndpoint = httpsUrl(as?.["token_endpoint"]);
  if (!as || !authorizationEndpoint || !tokenEndpoint) {
    throw new Error(`Couldn't read the OAuth metadata of ${issuer}`);
  }
  const methods = as["code_challenge_methods_supported"];
  if (Array.isArray(methods) && !methods.includes("S256")) {
    throw new Error(
      "The authorization server doesn't support PKCE (S256), which MCP requires",
    );
  }
  const scopes = prm["scopes_supported"];
  const registration = httpsUrl(as["registration_endpoint"]);
  return {
    auth: "oauth",
    issuer,
    authorizationEndpoint,
    tokenEndpoint,
    ...(registration ? { registrationEndpoint: registration } : {}),
    resource: httpsUrl(prm["resource"]) ?? serverUrl,
    scopes: Array.isArray(scopes)
      ? scopes.filter((x): x is string => typeof x === "string")
      : [],
  };
}

/** Dynamic client registration as a public client (PKCE, no secret). */
export async function registerClient(
  registrationEndpoint: string,
  redirectUri: string,
  fetcher: Fetcher,
): Promise<{ clientId: string; clientSecret?: string }> {
  const response = await fetcher(
    new Request(registrationEndpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        client_name: "agentty",
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }),
  );
  const body: unknown = await response.json().catch(() => null);
  const clientId = isRecord(body) ? body["client_id"] : undefined;
  if (!response.ok || typeof clientId !== "string") {
    const detail =
      isRecord(body) && typeof body["error_description"] === "string"
        ? `: ${body["error_description"]}`
        : "";
    throw new Error(
      `The server refused agentty's client registration (HTTP ${response.status})${detail}. If it only allows listed redirect URLs, add ${redirectUri}.`,
    );
  }
  const secret = isRecord(body) ? body["client_secret"] : undefined;
  return {
    clientId,
    ...(typeof secret === "string" ? { clientSecret: secret } : {}),
  };
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export function randomToken(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** PKCE S256 challenge for a verifier. */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return base64url(new Uint8Array(digest));
}

export function authorizeUrl(
  cfg: McpOAuthConfig,
  { state, challenge }: { state: string; challenge: string },
): string {
  const url = new URL(cfg.authorizationEndpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: cfg.resource,
    ...(cfg.scopes.length > 0 ? { scope: cfg.scopes.join(" ") } : {}),
  }).toString();
  return url.toString();
}

async function tokenRequest(
  cfg: McpOAuthConfig,
  params: Record<string, string>,
  fetcher: Fetcher,
  now: number,
): Promise<StoredTokens> {
  const body = new URLSearchParams({
    ...params,
    client_id: cfg.clientId,
    resource: cfg.resource,
    ...(cfg.clientSecret ? { client_secret: cfg.clientSecret } : {}),
  });
  const response = await fetcher(
    new Request(cfg.tokenEndpoint, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }),
  );
  const json: unknown = await response.json().catch(() => null);
  const accessToken = isRecord(json) ? json["access_token"] : undefined;
  if (!response.ok || typeof accessToken !== "string") {
    const reason =
      isRecord(json) && typeof json["error"] === "string"
        ? json["error"]
        : `HTTP ${response.status}`;
    throw new Error(`Token request failed (${reason})`);
  }
  const refresh = isRecord(json) ? json["refresh_token"] : undefined;
  const expiresIn = isRecord(json) ? json["expires_in"] : undefined;
  return {
    accessToken,
    ...(typeof refresh === "string" ? { refreshToken: refresh } : {}),
    expiresAt: typeof expiresIn === "number" ? now + expiresIn * 1000 : null,
  };
}

export function exchangeCode(
  cfg: McpOAuthConfig,
  code: string,
  verifier: string,
  fetcher: Fetcher,
  now: number,
): Promise<StoredTokens> {
  return tokenRequest(
    cfg,
    {
      grant_type: "authorization_code",
      code,
      redirect_uri: cfg.redirectUri,
      code_verifier: verifier,
    },
    fetcher,
    now,
  );
}

export function needsRefresh(tokens: StoredTokens, now: number): boolean {
  return (
    tokens.expiresAt !== null && tokens.expiresAt - now < REFRESH_MARGIN_MS
  );
}

/** Refreshes; keeps the old refresh token if the server didn't rotate it. */
export async function refreshTokens(
  cfg: McpOAuthConfig,
  tokens: StoredTokens,
  fetcher: Fetcher,
  now: number,
): Promise<StoredTokens> {
  if (!tokens.refreshToken) throw new Error("No refresh token");
  const next = await tokenRequest(
    cfg,
    { grant_type: "refresh_token", refresh_token: tokens.refreshToken },
    fetcher,
    now,
  );
  return { ...next, refreshToken: next.refreshToken ?? tokens.refreshToken };
}
