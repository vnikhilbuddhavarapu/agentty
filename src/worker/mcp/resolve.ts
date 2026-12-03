import type {
  McpLaunchServer,
  McpServer,
  McpServerView,
} from "../../shared/mcp";

/** Shared servers first; a user's own servers only when the owner allows them. */
export function visibleServers(
  shared: McpServer[],
  own: McpServer[],
  allowUserServers: boolean,
): McpServer[] {
  return [...shared, ...(allowUserServers ? own : [])];
}

/** `configured` lists header names set, or "oauth" when signed in to an OAuth server. */
export function isReady(
  server: McpServer,
  configured: readonly string[] = [],
): boolean {
  if (server.auth === "oauth") return configured.includes("oauth");
  return (
    server.auth === "none" ||
    server.headerNames.every((n) => configured.includes(n))
  );
}

/** Header names per server, plus "oauth" for OAuth servers the user is signed in to. */
export function configuredMap(
  headerNames: Record<string, string[]>,
  oauthConnected: readonly string[],
): Record<string, string[]> {
  const map = { ...headerNames };
  for (const id of oauthConnected) map[id] = [...(map[id] ?? []), "oauth"];
  return map;
}

export function toViews(
  servers: McpServer[],
  configured: Record<string, string[]>,
  { isOwner }: { isOwner: boolean },
): McpServerView[] {
  return servers.map((server) => {
    const { oauth, ...rest } = server;
    const names = configured[server.id] ?? [];
    return Object.assign(rest, {
      ...(oauth ? { issuer: oauth.issuer } : {}),
      ready: isReady(server, names),
      configured: names,
      canDelete: server.scope === "user" || isOwner,
    });
  });
}

/** Ready servers for a sandbox, minus the ones its settings turned off. */
export function launchServers(
  servers: McpServer[],
  credentials: Record<string, Record<string, string>>,
  disabled: readonly string[],
  oauthConnected: readonly string[] = [],
): McpLaunchServer[] {
  const configured = configuredMap(
    Object.fromEntries(
      Object.entries(credentials).map(([id, v]) => [id, Object.keys(v)]),
    ),
    oauthConnected,
  );
  return servers
    .filter((s) => !disabled.includes(s.id) && isReady(s, configured[s.id]))
    .map((s) => {
      const server: McpLaunchServer = {
        id: s.id,
        name: s.name,
        url: s.url,
        headers: s.auth === "headers" ? (credentials[s.id] ?? {}) : {},
      };
      if (s.auth === "oauth" && s.oauth) server.oauth = s.oauth;
      return server;
    });
}
