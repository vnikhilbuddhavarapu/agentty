import { describe, expect, it } from "vitest";
import {
  matchesServer,
  type McpListResponse,
  parseCredentials,
  parseMcpServer,
  toolCalls,
} from "../../src/shared/mcp";
import { DEFAULT_CONFIG } from "../../src/shared/settings";
import { launchServers } from "../../src/worker/mcp/resolve";
import { handleApi, type ApiEnv } from "../../src/worker/router";
import {
  fakeConfig,
  fakeRegistry,
  fakeSandboxStub,
  fakeBucket,
} from "./support/fakes";

const blocked = ["sandbox.example.com", "claude-code.example.com"];

describe("MCP server validation", () => {
  it("accepts https servers and normalises header names", () => {
    expect(
      parseMcpServer(
        {
          name: "Docs",
          url: "https://mcp.example.com/mcp#x",
          auth: "headers",
          headerNames: [" X-API-Key ", "X-API-Key"],
        },
        "user",
        blocked,
      ),
    ).toEqual({
      ok: true,
      value: {
        name: "Docs",
        url: "https://mcp.example.com/mcp",
        auth: "headers",
        headerNames: ["X-API-Key"],
        scope: "user",
      },
    });
  });

  it.each([
    [{ name: "A", url: "http://mcp.example.com", auth: "none" }, "https"],
    [{ name: "A", url: "https://u:p@mcp.example.com", auth: "none" }, "https"],
    [
      {
        name: "A",
        url: "https://claude-code.example.com/x",
        auth: "none",
      },
      "can't be used",
    ],
    [
      { name: "A", url: "https://m.example.com", auth: "basic" },
      "auth must be",
    ],
    [
      {
        name: "A",
        url: "https://m.example.com",
        auth: "headers",
        headerNames: [],
      },
      "header names",
    ],
    [
      {
        name: "A",
        url: "https://m.example.com",
        auth: "headers",
        headerNames: ["Cookie"],
      },
      "can't be used as a header",
    ],
    [
      {
        name: "A",
        url: "https://m.example.com",
        auth: "headers",
        headerNames: ["cf-access-client-id"],
      },
      "can't be used as a header",
    ],
    [{ name: "", url: "https://m.example.com", auth: "none" }, "name"],
  ])("rejects %j", (input, message) => {
    const result = parseMcpServer(input, "user", blocked);
    expect(result.ok ? "" : result.error).toContain(message);
  });

  it("requires every header value, without line breaks", () => {
    expect(
      parseCredentials({ values: { A: "1", B: "2" } }, ["A", "B"]),
    ).toEqual({ ok: true, value: { A: "1", B: "2" } });
    expect(parseCredentials({ values: { A: "1" } }, ["A", "B"]).ok).toBe(false);
    expect(
      parseCredentials({ values: { A: "1\r\nX-Evil: 1" } }, ["A"]).ok,
    ).toBe(false);
  });

  it("matches the server's origin and path, and finds tools/call names", () => {
    const s = { url: "https://m.example.com/mcp" };
    expect(matchesServer(new URL("https://m.example.com/mcp"), s)).toBe(true);
    expect(
      matchesServer(new URL("https://m.example.com/mcp/messages"), s),
    ).toBe(true);
    expect(matchesServer(new URL("https://m.example.com/mcpx"), s)).toBe(false);
    expect(matchesServer(new URL("https://evil.example.com/mcp"), s)).toBe(
      false,
    );
    expect(toolCalls({ method: "tools/call", params: { name: "x" } })).toEqual([
      "x",
    ]);
    expect(toolCalls({ method: "tools/list" })).toEqual([]);
  });

  it("launches only ready, enabled servers", () => {
    const servers = [
      {
        id: "open",
        name: "Open",
        url: "https://a.example.com/mcp",
        auth: "none" as const,
        headerNames: [],
        scope: "shared" as const,
      },
      {
        id: "keyed",
        name: "Keyed",
        url: "https://b.example.com/mcp",
        auth: "headers" as const,
        headerNames: ["K"],
        scope: "user" as const,
      },
      {
        id: "off",
        name: "Off",
        url: "https://c.example.com/mcp",
        auth: "none" as const,
        headerNames: [],
        scope: "user" as const,
      },
    ];
    expect(launchServers(servers, {}, ["off"]).map((s) => s.id)).toEqual([
      "open",
    ]);
    expect(launchServers(servers, { keyed: { K: "v" } }, ["off"])).toEqual([
      {
        id: "open",
        name: "Open",
        url: "https://a.example.com/mcp",
        headers: {},
      },
      {
        id: "keyed",
        name: "Keyed",
        url: "https://b.example.com/mcp",
        headers: { K: "v" },
      },
    ]);
  });
});

function env(allowUserServers = true) {
  const config = fakeConfig({ ...DEFAULT_CONFIG, mcp: { allowUserServers } });
  const registry = fakeRegistry();
  const apiEnv: ApiEnv = {
    ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com",
    ACCESS_AUD: "aud",
    APP_ORIGIN: "http://localhost:5199",
    DEV_IDENTITY_EMAIL: "dev@example.com",
    GATEWAY_DOMAIN: "example.com",
    SANDBOX: { getByName: () => fakeSandboxStub() },
    REGISTRY: registry,
    CONFIG: config,
    BACKUPS: fakeBucket().bucket,
  };
  return { apiEnv, config, registry };
}

const call = (e: ApiEnv, method: string, path: string, body?: unknown) =>
  handleApi(
    new Request(`http://localhost:5199${path}`, {
      method,
      headers: {
        origin: "http://localhost:5199",
        "content-type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    e,
  );

describe("MCP routes", () => {
  it("adds user and shared servers, stores values per user, and never returns them", async () => {
    const { apiEnv, config, registry } = env();
    await call(apiEnv, "POST", "/api/mcp", {
      name: "Keyed",
      url: "https://k.example.com/mcp",
      auth: "headers",
      headerNames: ["X-Key"],
    });
    await call(apiEnv, "POST", "/api/mcp", {
      name: "Docs",
      url: "https://d.example.com/mcp",
      auth: "none",
      scope: "shared",
    });
    expect(registry.own().map((s) => s.id)).toEqual(["keyed"]);
    expect(config.shared().map((s) => s.id)).toEqual(["docs"]);

    expect(
      (
        await call(apiEnv, "PUT", "/api/mcp/keyed/credentials", {
          values: { "X-Key": "s3cret" },
        })
      ).status,
    ).toBe(200);
    expect(registry.values()).toEqual({ keyed: { "X-Key": "s3cret" } });

    const parsed = await (
      await call(apiEnv, "GET", "/api/mcp")
    ).json<McpListResponse>();
    expect(JSON.stringify(parsed)).not.toContain("s3cret");
    expect(parsed.servers.map((s) => [s.id, s.ready])).toEqual([
      ["docs", true],
      ["keyed", true],
    ]);

    expect((await call(apiEnv, "DELETE", "/api/mcp/keyed")).status).toBe(200);
    expect(registry.values()).toEqual({});
  });

  it("refuses user servers when the owner turned them off", async () => {
    const { apiEnv } = env(false);
    const response = await call(apiEnv, "POST", "/api/mcp", {
      name: "Mine",
      url: "https://m.example.com/mcp",
      auth: "none",
    });
    expect(response.status).toBe(403);
  });
});
