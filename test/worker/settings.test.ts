import { describe, expect, it } from "vitest";
import { claudeCode } from "../../src/agents/claude-code";
import {
  DEFAULT_CONFIG,
  hostAllowed,
  normalizeHost,
  parseOwnerConfig,
  parseSandboxSettings,
} from "../../src/shared/settings";
import type { Identity } from "../../src/worker/auth/types";
import {
  handleApi,
  isOwner,
  offeredModels,
  type ApiEnv,
} from "../../src/worker/router";
import {
  fakeConfig,
  fakeRegistry,
  fakeSandboxStub,
  fakeBucket,
} from "./support/fakes";

const limits = DEFAULT_CONFIG.limits;
const valid = DEFAULT_CONFIG.defaults;

describe("sandbox settings validation", () => {
  it("accepts valid settings and normalises hosts", () => {
    const result = parseSandboxSettings(
      {
        ...valid,
        network: {
          mode: "allowlist",
          allowlist: [" API.Example.com. ", "*.npmjs.org", "api.example.com"],
        },
      },
      limits,
    );
    expect(result).toEqual({
      ok: true,
      value: {
        ...valid,
        network: {
          mode: "allowlist",
          allowlist: ["api.example.com", "*.npmjs.org"],
        },
      },
    });
  });

  it.each([
    [
      { ...valid, network: { mode: "wide-open", allowlist: [] } },
      "network.mode",
    ],
    [
      { ...valid, network: { mode: "allowlist", allowlist: ["not a host"] } },
      "isn't a valid host",
    ],
    [
      { ...valid, network: { mode: "allowlist", allowlist: ["http://x.com"] } },
      "isn't a valid host",
    ],
    [{ ...valid, idleMinutes: 7 }, "idleMinutes"],
    [{ ...valid, idleMinutes: 60 }, "idleMinutes"],
    [{ ...valid, instance: "standard-4" }, "instance must be one of"],
    [{ ...valid, autoApprove: "yes" }, "autoApprove"],
  ])("rejects %j", (input, message) => {
    // Default limits: up to 60 minutes idle, standard-1..3 only.
    const result = parseSandboxSettings(input, {
      ...limits,
      maxIdleMinutes: 30,
    });
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.error).toContain(message);
  });

  it("matches exact hosts and *.domain patterns only", () => {
    expect(hostAllowed("a.example.com", ["*.example.com"])).toBe(true);
    expect(hostAllowed("example.com", ["*.example.com"])).toBe(true);
    expect(hostAllowed("evilexample.com", ["*.example.com"])).toBe(false);
    expect(hostAllowed("example.com.evil.io", ["example.com"])).toBe(false);
    expect(normalizeHost("*.*.x.com")).toBeNull();
  });
});

describe("owner config", () => {
  const agentModels = { "claude-code": claudeCode.models.map((m) => m.id) };

  it("validates model policies against each agent's real models", () => {
    const ok = parseOwnerConfig(
      {
        ...DEFAULT_CONFIG,
        models: {
          "claude-code": {
            enabled: ["claude-opus-5-5", "nope"],
            default: "claude-opus-5-5",
          },
        },
      },
      agentModels,
    );
    expect(ok.ok && ok.value.models).toEqual({
      "claude-code": {
        enabled: ["claude-opus-5-5"],
        default: "claude-opus-5-5",
      },
    });
    const bad = parseOwnerConfig(
      {
        ...DEFAULT_CONFIG,
        models: {
          "claude-code": {
            enabled: ["claude-opus-5-5"],
            default: "claude-haiku-5-5",
          },
        },
      },
      agentModels,
    );
    expect(bad.ok).toBe(false);
    expect(
      parseOwnerConfig(
        { ...DEFAULT_CONFIG, models: { ghost: { enabled: [], default: "" } } },
        agentModels,
      ).ok,
    ).toBe(false);
  });

  it("rejects defaults that exceed its own limits", () => {
    const result = parseOwnerConfig(
      {
        ...DEFAULT_CONFIG,
        limits: { maxIdleMinutes: 15, instances: ["basic"] },
      },
      agentModels,
    );
    expect(result.ok).toBe(false);
  });

  it("offers only the enabled models, with the owner's default", () => {
    const offered = offeredModels(claudeCode, {
      enabled: ["claude-haiku-5-5", "claude-opus-5-5"],
      default: "claude-haiku-5-5",
    });
    expect(offered.defaultModel).toBe("claude-haiku-5-5");
    expect(offered.models.map((m) => m.id)).toEqual([
      "claude-opus-5-5",
      "claude-haiku-5-5",
    ]);
    expect(offered.models.find((m) => m.default)?.id).toBe("claude-haiku-5-5");
  });
});

const person = (
  email: string,
  source: Identity["source"] = "access",
): Identity => ({
  email,
  uid: "u",
  name: null,
  source,
});

describe("owner access", () => {
  const env: Pick<ApiEnv, "OWNER_EMAILS"> = {
    OWNER_EMAILS: " Owner@Example.com ,other@example.com",
  };

  it("is granted to listed emails (case-insensitive) and the local dev identity only", () => {
    expect(isOwner(person("owner@example.com"), env)).toBe(true);
    expect(isOwner(person("someone@example.com"), env)).toBe(false);
    expect(isOwner(person("anyone@example.com", "dev"), env)).toBe(true);
    expect(isOwner(person("owner@example.com"), {})).toBe(false);
  });

  it("PUT /api/config saves a valid config and rejects an invalid one", async () => {
    const config = fakeConfig();
    const apiEnv: ApiEnv = {
      ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com",
      ACCESS_AUD: "aud",
      APP_ORIGIN: "http://localhost:5199",
      DEV_IDENTITY_EMAIL: "dev@example.com",
      GATEWAY_DOMAIN: "example.com",
      SANDBOX: { getByName: () => fakeSandboxStub() },
      REGISTRY: fakeRegistry(),
      CONFIG: config,
      BACKUPS: fakeBucket().bucket,
    };
    const put = (body: unknown) =>
      handleApi(
        new Request("http://localhost:5199/api/config", {
          method: "PUT",
          headers: {
            origin: "http://localhost:5199",
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        }),
        apiEnv,
      );
    const next = { ...DEFAULT_CONFIG, mcp: { allowUserServers: false } };
    expect((await put(next)).status).toBe(200);
    expect(config.current().mcp.allowUserServers).toBe(false);
    expect(
      (await put({ ...next, limits: { maxIdleMinutes: 3, instances: [] } }))
        .status,
    ).toBe(400);
    expect(config.current()).toEqual(next);
  });
});
