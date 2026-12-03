import { describe, expect, it } from "vitest";
import type { McpOAuthConfig } from "../../src/shared/mcp";
import { DEFAULT_CONFIG } from "../../src/shared/settings";
import {
  authorizeUrl,
  discover,
  needsRefresh,
  pkceChallenge,
  refreshTokens,
  resourceMetadataFrom,
  type Fetcher,
} from "../../src/worker/mcp/oauth";
import {
  handleOutbound,
  type OutboundProps,
} from "../../src/worker/outbound/Outbound";
import { handleApi, type ApiEnv } from "../../src/worker/router";
import {
  fakeConfig,
  fakeRegistry,
  fakeSandboxStub,
  fakeBucket,
} from "./support/fakes";

const cfg: McpOAuthConfig = {
  issuer: "https://auth.example.com",
  authorizationEndpoint: "https://auth.example.com/authorize",
  tokenEndpoint: "https://auth.example.com/token",
  resource: "https://mcp.example.com/mcp",
  scopes: ["read"],
  clientId: "client-1",
  redirectUri: "https://sandbox.example/api/mcp/oauth/callback",
  dynamic: true,
};

/** Routes requests by URL to canned responses. */
function fakeFetch(
  routes: Record<string, () => Response>,
): Fetcher & { seen: Request[] } {
  const seen: Request[] = [];
  const f = (req: Request) => {
    seen.push(req);
    const handler = routes[req.url];
    return Promise.resolve(
      handler ? handler() : new Response("not found", { status: 404 }),
    );
  };
  return Object.assign(f, { seen });
}

describe("OAuth discovery", () => {
  it("reads resource_metadata from WWW-Authenticate", () => {
    expect(
      resourceMetadataFrom(
        'Bearer realm="x", resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource"',
      ),
    ).toBe("https://mcp.example.com/.well-known/oauth-protected-resource");
    expect(resourceMetadataFrom("Bearer")).toBeNull();
  });

  it("follows 401 → protected resource metadata → authorization server metadata", async () => {
    const f = fakeFetch({
      "https://mcp.example.com/mcp": () =>
        new Response("", {
          status: 401,
          headers: {
            "www-authenticate":
              'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/mcp"',
          },
        }),
      "https://mcp.example.com/.well-known/oauth-protected-resource/mcp": () =>
        Response.json({
          resource: "https://mcp.example.com/mcp",
          authorization_servers: ["https://auth.example.com"],
          scopes_supported: ["read"],
        }),
      "https://auth.example.com/.well-known/oauth-authorization-server": () =>
        Response.json({
          authorization_endpoint: "https://auth.example.com/authorize",
          token_endpoint: "https://auth.example.com/token",
          registration_endpoint: "https://auth.example.com/register",
          code_challenge_methods_supported: ["S256"],
        }),
    });
    expect(await discover("https://mcp.example.com/mcp", f)).toEqual({
      auth: "oauth",
      issuer: "https://auth.example.com",
      authorizationEndpoint: "https://auth.example.com/authorize",
      tokenEndpoint: "https://auth.example.com/token",
      registrationEndpoint: "https://auth.example.com/register",
      resource: "https://mcp.example.com/mcp",
      scopes: ["read"],
    });
  });

  it("reports public and header-auth servers", async () => {
    expect(
      await discover(
        "https://a.example.com/mcp",
        fakeFetch({ "https://a.example.com/mcp": () => Response.json({}) }),
      ),
    ).toEqual({ auth: "none" });
    expect(
      await discover(
        "https://b.example.com/mcp",
        fakeFetch({
          "https://b.example.com/mcp": () => new Response("", { status: 401 }),
        }),
      ),
    ).toEqual({ auth: "headers" });
  });

  it("refuses authorization servers without PKCE S256", async () => {
    const f = fakeFetch({
      "https://mcp.example.com/mcp": () => new Response("", { status: 401 }),
      "https://mcp.example.com/.well-known/oauth-protected-resource/mcp": () =>
        Response.json({ authorization_servers: ["https://auth.example.com"] }),
      "https://auth.example.com/.well-known/oauth-authorization-server": () =>
        Response.json({
          authorization_endpoint: "https://auth.example.com/authorize",
          token_endpoint: "https://auth.example.com/token",
          code_challenge_methods_supported: ["plain"],
        }),
    });
    await expect(discover("https://mcp.example.com/mcp", f)).rejects.toThrow(
      "PKCE",
    );
  });
});

describe("authorization request and tokens", () => {
  it("builds an authorize URL with PKCE S256, state and the resource", async () => {
    const challenge = await pkceChallenge(
      "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
    );
    // RFC 7636 appendix B test vector.
    expect(challenge).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    const url = new URL(authorizeUrl(cfg, { state: "s1", challenge }));
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: "client-1",
      redirect_uri: cfg.redirectUri,
      state: "s1",
      code_challenge: challenge,
      code_challenge_method: "S256",
      resource: cfg.resource,
      scope: "read",
    });
  });

  it("refreshes near expiry and keeps the refresh token if not rotated", async () => {
    expect(
      needsRefresh({ accessToken: "a", expiresAt: 1_000_000 }, 999_000),
    ).toBe(true);
    expect(needsRefresh({ accessToken: "a", expiresAt: null }, 0)).toBe(false);
    const f = fakeFetch({
      [cfg.tokenEndpoint]: () =>
        Response.json({ access_token: "new", expires_in: 3600 }),
    });
    const next = await refreshTokens(
      cfg,
      { accessToken: "old", refreshToken: "r1", expiresAt: 0 },
      f,
      10,
    );
    expect(next).toEqual({
      accessToken: "new",
      refreshToken: "r1",
      expiresAt: 10 + 3_600_000,
    });
    const sent = new URLSearchParams(await f.seen[0]?.text());
    expect(Object.fromEntries(sent)).toMatchObject({
      grant_type: "refresh_token",
      refresh_token: "r1",
      resource: cfg.resource,
    });
  });
});

describe("OAuth callback", () => {
  it("rejects an unknown or reused state without touching tokens", async () => {
    const registry = fakeRegistry();
    const env: ApiEnv = {
      ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com",
      ACCESS_AUD: "aud",
      APP_ORIGIN: "http://localhost:5199",
      DEV_IDENTITY_EMAIL: "dev@example.com",
      GATEWAY_DOMAIN: "example.com",
      SANDBOX: { getByName: () => fakeSandboxStub() },
      REGISTRY: registry,
      CONFIG: fakeConfig(DEFAULT_CONFIG),
      BACKUPS: fakeBucket().bucket,
    };
    const response = await handleApi(
      new Request(
        "http://localhost:5199/api/mcp/oauth/callback?code=abc&state=forged",
      ),
      env,
    );
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("Sign-in expired");
    expect(await registry.getByName("x").oauthConnected()).toEqual([]);
  });
});

const deps = (token: string | null, forwarded: Request[]) => ({
  auth: null,
  upstream: (req: Request) => {
    forwarded.push(req);
    return Promise.resolve(new Response("ok"));
  },
  log: () => {},
  onToolCall: () => {},
  now: () => 0,
  accessToken: () => Promise.resolve(token),
});

describe("outbound with OAuth servers", () => {
  const props: OutboundProps = {
    uid: "u",
    email: "ada@example.com",
    agentId: "codex",
    sandboxId: "do-1",
    session: "main",
    gatewayHost: "claude-code.example.com",
    network: { mode: "locked", allowlist: [] },
    mcp: [
      {
        id: "portal",
        name: "Portal",
        url: "https://mcp.example.com/mcp",
        headers: {},
        oauth: cfg,
      },
    ],
  };

  it("adds the user's bearer token", async () => {
    const forwarded: Request[] = [];
    await handleOutbound(
      new Request("https://mcp.example.com/mcp", {
        method: "POST",
        body: "{}",
      }),
      props,
      deps("tok", forwarded),
    );
    expect(forwarded[0]?.headers.get("authorization")).toBe("Bearer tok");
  });

  it("answers 403 (no WWW-Authenticate) when the user isn't signed in", async () => {
    const forwarded: Request[] = [];
    const response = await handleOutbound(
      new Request("https://mcp.example.com/mcp", {
        method: "POST",
        body: "{}",
      }),
      props,
      deps(null, forwarded),
    );
    expect(response.status).toBe(403);
    expect(response.headers.has("www-authenticate")).toBe(false);
    expect(await response.text()).toContain("Sign in to Portal again");
    expect(forwarded).toEqual([]);
  });
});
