import { describe, expect, it } from "vitest";
import { serviceTokenAuth } from "../../src/worker/outbound/gateway-auth";
import {
  handleOutbound,
  type OutboundDeps,
  type OutboundProps,
} from "../../src/worker/outbound/Outbound";
import { DEFAULT_ALLOWLIST } from "../../src/shared/settings";

const props: OutboundProps = {
  uid: "sub-ada",
  email: "ada@example.com",
  agentId: "claude-code",
  sandboxId: "do-123",
  session: "main",
  gatewayHost: "claude-code.example.com",
  network: { mode: "allowlist", allowlist: [...DEFAULT_ALLOWLIST] },
  mcp: [],
};

const TOKEN_ID = "client-id.access";
const TOKEN_SECRET = "super-secret-value";
const GATEWAY = "https://claude-code.example.com/anthropic/v1/messages";

function setup(auth = serviceTokenAuth(TOKEN_ID, TOKEN_SECRET)) {
  const forwarded: Request[] = [];
  const logs: Record<string, string>[] = [];
  const deps: OutboundDeps = {
    auth,
    upstream: (req) => {
      forwarded.push(req);
      return Promise.resolve(new Response("upstream"));
    },
    log: (entry) => logs.push(entry),
    onToolCall: () => {},
    now: () => 0,
    accessToken: () => Promise.resolve(null),
  };
  return { deps, forwarded, logs };
}

describe("outbound policy", () => {
  it("adds the service token and per-user metadata, stripping client credentials", async () => {
    const { deps, forwarded } = setup();
    const request = new Request(GATEWAY, {
      method: "POST",
      body: "{}",
      headers: {
        "x-api-key": "provided-by-worker",
        authorization: "Bearer stolen",
        "cf-aig-metadata": '{"user":"victim@example.com"}',
        "cf-aig-authorization": "Bearer forged",
        "cf-access-client-id": "forged",
        "cf-access-jwt-assertion": "forged",
        cookie: "CF_Authorization=forged",
        "anthropic-version": "2023-06-01",
      },
    });

    await handleOutbound(request, props, deps);

    const sent = forwarded[0];
    expect(sent?.url).toBe(GATEWAY);
    const headers = Object.fromEntries(sent?.headers ?? []);
    expect(headers).toEqual({
      "anthropic-version": "2023-06-01",
      "content-type": "text/plain;charset=UTF-8",
      "cf-access-client-id": TOKEN_ID,
      "cf-access-client-secret": TOKEN_SECRET,
      "cf-aig-metadata": JSON.stringify({
        user: "ada@example.com",
        uid: "sub-ada",
        agent: "claude-code",
        sandbox: "do-123",
        session: "main",
      }),
    });
  });

  it("forwards allowlisted hosts unchanged, without credentials", async () => {
    const { deps, forwarded } = setup();
    await handleOutbound(
      new Request("https://registry.npmjs.org/react", {
        headers: { authorization: "Bearer npm-token" },
      }),
      props,
      deps,
    );
    const headers = forwarded[0]?.headers;
    expect(headers?.get("authorization")).toBe("Bearer npm-token");
    expect(headers?.has("cf-access-client-secret")).toBe(false);
    expect(headers?.has("cf-aig-metadata")).toBe(false);
  });

  it.each([
    [
      "plain HTTP",
      "http://claude-code.example.com/anthropic/v1/messages",
      "reachable only over HTTPS",
    ],
    [
      "an unknown host",
      "https://example.com/",
      "example.com is not on this sandbox's allowlist",
    ],
    [
      "another agent's gateway",
      "https://codex.example.com/openai/responses",
      "not on this sandbox's allowlist",
    ],
    [
      "a gateway path outside the agent's prefix",
      "https://claude-code.example.com/openai/responses",
      "not on this sandbox's allowlist",
    ],
  ])("denies %s with 403 and logs it", async (_label, url, message) => {
    const { deps, forwarded, logs } = setup();
    const response = await handleOutbound(new Request(url), props, deps);

    expect(response.status).toBe(403);
    const body = await response.text();
    expect(body).toContain(message);
    expect(body).not.toContain(TOKEN_SECRET);
    expect(forwarded).toEqual([]);
    expect(logs).toEqual([
      { sandbox: "do-123", host: new URL(url).hostname, decision: "deny" },
    ]);
  });

  it("fails closed when gateway credentials are missing", async () => {
    const { deps, forwarded } = setup();
    const response = await handleOutbound(new Request(GATEWAY), props, {
      ...deps,
      auth: null,
    });
    expect(response.status).toBe(500);
    expect(forwarded).toEqual([]);
  });
});

describe("each agent reaches only its own gateway", () => {
  it.each([
    [
      "codex",
      "https://codex.example.com/openai/responses",
      "https://claude-code.example.com/anthropic/v1/messages",
    ],
    [
      "opencode",
      "https://opencode.example.com/workers-ai/v1/chat/completions",
      "https://codex.example.com/openai/responses",
    ],
  ])("%s", async (agentId, own, other) => {
    const { deps, forwarded } = setup();
    const agentProps = {
      ...props,
      agentId,
      gatewayHost: `${agentId}.example.com`,
    };
    expect(
      (await handleOutbound(new Request(own), agentProps, deps)).status,
    ).toBe(200);
    expect(
      (await handleOutbound(new Request(other), agentProps, deps)).status,
    ).toBe(403);
    expect(forwarded).toHaveLength(1);
    expect(
      JSON.parse(forwarded[0]?.headers.get("cf-aig-metadata") ?? "{}"),
    ).toMatchObject({ agent: agentId });
  });
});

describe("network modes", () => {
  const url = "https://api.example.com/v1";
  it.each([
    ["locked", [], 403, "locked to the AI gateway"],
    ["allowlist", ["api.example.com"], 200, "upstream"],
    ["allowlist", ["*.example.com"], 200, "upstream"],
    ["allowlist", ["example.org"], 403, "allowlist"],
    ["open", [], 200, "upstream"],
  ] as const)("%s %j -> %i", async (mode, allowlist, status, message) => {
    const { deps } = setup();
    const response = await handleOutbound(
      new Request(url),
      { ...props, network: { mode, allowlist: [...allowlist] } },
      deps,
    );
    expect(response.status).toBe(status);
    expect(await response.text()).toContain(message);
  });

  it("keeps the gateway reachable when locked, and plain HTTP blocked when open", async () => {
    const { deps } = setup();
    const locked = {
      ...props,
      network: { mode: "locked" as const, allowlist: [] },
    };
    const open = {
      ...props,
      network: { mode: "open" as const, allowlist: [] },
    };
    expect(
      (await handleOutbound(new Request(GATEWAY), locked, deps)).status,
    ).toBe(200);
    expect(
      (await handleOutbound(new Request("http://api.example.com/"), open, deps))
        .status,
    ).toBe(403);
  });
});

describe("MCP servers", () => {
  const server = {
    id: "tools",
    name: "Tools",
    url: "https://mcp.example.com/mcp",
    headers: { Authorization: "Bearer user-secret" },
  };
  const withMcp = {
    ...props,
    network: { mode: "locked" as const, allowlist: [] },
    mcp: [server],
  };

  it("adds the user's headers (replacing the client's), even when the network is locked", async () => {
    const { deps, forwarded } = setup();
    const response = await handleOutbound(
      new Request("https://mcp.example.com/mcp", {
        method: "POST",
        headers: {
          authorization: "Bearer forged",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {},
        }),
      }),
      withMcp,
      deps,
    );
    expect(response.status).toBe(200);
    expect(forwarded[0]?.headers.get("authorization")).toBe(
      "Bearer user-secret",
    );
  });

  it("records each tools/call with status and duration", async () => {
    const calls: unknown[] = [];
    let t = 100;
    const { deps } = setup();
    await handleOutbound(
      new Request("https://mcp.example.com/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify([
          {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "create_issue" },
          },
          { jsonrpc: "2.0", id: 2, method: "tools/list" },
        ]),
      }),
      withMcp,
      {
        ...deps,
        now: () => (t += 25),
        onToolCall: (r) => calls.push(r),
      },
    );
    expect(calls).toEqual([
      { server: "Tools", tools: ["create_issue"], status: 200, ms: 25 },
    ]);
  });

  it("doesn't treat another path or host as the MCP server", async () => {
    const { deps, forwarded } = setup();
    const other = await handleOutbound(
      new Request("https://mcp.example.com/admin"),
      withMcp,
      deps,
    );
    expect(other.status).toBe(403);
    expect(forwarded).toEqual([]);
  });
});
