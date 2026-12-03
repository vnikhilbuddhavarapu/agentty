import { describe, expect, it } from "vitest";
import { agents } from "../../src/agents";
import { claudeCode } from "../../src/agents/claude-code";
import { codex } from "../../src/agents/codex";
import { opencode } from "../../src/agents/opencode";

const ctx = {
  model: "claude-sonnet-5-5",
  autoApprove: true,
  gatewayHost: "gw.example.com",
  mcp: [],
};

describe("agent registry", () => {
  it("has unique ids and exactly one default model per agent", () => {
    expect(new Set(agents.map((a) => a.id)).size).toBe(agents.length);
    for (const agent of agents) {
      expect(agent.models.filter((m) => m.default)).toHaveLength(1);
    }
  });

  it("never puts a real credential in any agent environment", () => {
    const secretLike = agents.flatMap((agent) =>
      Object.entries(agent.env(ctx)).filter(([key]) =>
        /KEY|TOKEN|SECRET/.test(key),
      ),
    );
    expect(secretLike.length).toBeGreaterThan(0);
    expect(new Set(secretLike.map(([, value]) => value))).toEqual(
      new Set(["provided-by-worker"]),
    );
  });
});

describe("Claude Code definition", () => {
  it("points at its gateway with a placeholder key", () => {
    expect(claudeCode.env(ctx)).toEqual({
      ANTHROPIC_BASE_URL: "https://gw.example.com/anthropic",
      ANTHROPIC_API_KEY: "provided-by-worker",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      IS_SANDBOX: "1",
    });
  });

  it("pre-seeds the files that skip every first-run screen (AGENT_SETUP.md)", () => {
    const files = Object.fromEntries(
      claudeCode
        .setupFiles(ctx)
        .map((f): [string, unknown] => [f.path, JSON.parse(f.content)]),
    );
    expect(files).toEqual({
      "/root/.claude.json": {
        hasCompletedOnboarding: true,
        customApiKeyResponses: {
          approved: ["provided-by-worker"],
          rejected: [],
        },
        projects: { "/workspace": { hasTrustDialogAccepted: true } },
      },
      "/root/.claude/settings.json": {
        skipDangerousModePermissionPrompt: true,
      },
    });
    const manual = claudeCode.setupFiles({
      ...ctx,
      autoApprove: false,
      gatewayHost: "gw.example.com",
    });
    expect(manual[1]?.content).toBe("{}");
  });

  it("launches with the model and resumes with a fresh-start fallback", () => {
    expect(claudeCode.launchCommand(ctx)).toEqual([
      "claude",
      "--model",
      "claude-sonnet-5-5",
      "--dangerously-skip-permissions",
    ]);
    expect(
      claudeCode.launchCommand({
        ...ctx,
        autoApprove: false,
        gatewayHost: "gw.example.com",
      }),
    ).toEqual(["claude", "--model", "claude-sonnet-5-5"]);
    expect(claudeCode.resumeCommand(ctx)).toEqual([
      "sh",
      "-c",
      'claude --continue "$@" || exec claude "$@"',
      "claude",
      "--model",
      "claude-sonnet-5-5",
      "--dangerously-skip-permissions",
    ]);
  });
});

describe("Codex definition", () => {
  const codexCtx = {
    model: "gpt-6.2-sol",
    autoApprove: true,
    gatewayHost: "gw.example.com",
    mcp: [],
  };

  it("configures the gateway provider and skips sign-in and trust screens", () => {
    const [file] = codex.setupFiles(codexCtx);
    expect(file?.path).toBe("/root/.codex/config.toml");
    expect(file?.content).toContain('model_provider = "cloudflare-ai-gateway"');
    expect(file?.content).toContain(
      'base_url = "https://gw.example.com/openai"',
    );
    expect(file?.content).toContain('wire_api = "responses"');
    expect(file?.content).toContain(
      '[projects."/workspace"]\ntrust_level = "trusted"',
    );
    expect(codex.env(codexCtx)).toEqual({});
  });

  it("launches and resumes with the model in bypass mode", () => {
    const flags = [
      "--model",
      "gpt-6.2-sol",
      "--dangerously-bypass-approvals-and-sandbox",
    ];
    expect(codex.launchCommand(codexCtx)).toEqual(["codex", ...flags]);
    expect(codex.resumeCommand(codexCtx)).toEqual([
      "codex",
      "resume",
      "--last",
      ...flags,
    ]);
  });
});

describe("OpenCode definition", () => {
  const ocCtx = {
    model: "@cf/qwen/qwen3.8-27b",
    autoApprove: true,
    gatewayHost: "gw.example.com",
    mcp: [],
  };

  it("routes every Workers AI model through the gateway custom domain", () => {
    const [file] = opencode.setupFiles(ocCtx);
    expect(file?.path).toBe("/root/.config/opencode/opencode.json");
    const config: unknown = JSON.parse(file?.content ?? "");
    expect(config).toMatchObject({
      disabled_providers: ["opencode"],
      enabled_providers: ["workers-ai-gateway"],
      provider: {
        "workers-ai-gateway": {
          options: {
            baseURL: "https://gw.example.com/workers-ai/v1",
            apiKey: "provided-by-worker",
          },
        },
      },
      permission: { edit: "allow", bash: "allow", webfetch: "allow" },
    });
    for (const model of opencode.models) {
      expect(file?.content).toContain(JSON.stringify(model.id));
    }
  });

  it("launches and continues with the provider-qualified model", () => {
    const model = ["--model", "workers-ai-gateway/@cf/qwen/qwen3.8-27b"];
    expect(opencode.launchCommand(ocCtx)).toEqual(["opencode", ...model]);
    expect(opencode.resumeCommand(ocCtx)).toEqual([
      "opencode",
      "--continue",
      ...model,
    ]);
  });
});

describe("MCP servers in each agent's launch", () => {
  const mcp = [{ id: "docs", url: "https://docs.example.com/mcp" }];

  it("Claude Code: a generated --mcp-config file with type http", () => {
    const launch = {
      model: "claude-sonnet-5-5",
      autoApprove: true,
      gatewayHost: "gw.example.com",
      mcp,
    };
    const file = claudeCode
      .setupFiles(launch)
      .find((f) => f.path.endsWith("claude-mcp.json"));
    expect(file?.overwrite).toBe(true);
    expect(JSON.parse(file?.content ?? "")).toEqual({
      mcpServers: {
        docs: { type: "http", url: "https://docs.example.com/mcp" },
      },
    });
    expect(claudeCode.launchCommand(launch).slice(-2)).toEqual([
      "--mcp-config",
      "/root/.agentty/claude-mcp.json",
    ]);
    expect(claudeCode.launchCommand({ ...launch, mcp: [] })).not.toContain(
      "--mcp-config",
    );
  });

  it("Codex: -c mcp_servers overrides (config.toml untouched)", () => {
    const launch = {
      model: "gpt-6.2-sol",
      autoApprove: true,
      gatewayHost: "gw.example.com",
      mcp,
    };
    expect(codex.launchCommand(launch).slice(-2)).toEqual([
      "-c",
      'mcp_servers.docs.url="https://docs.example.com/mcp"',
    ]);
    expect(codex.resumeCommand(launch)).toContain(
      'mcp_servers.docs.url="https://docs.example.com/mcp"',
    );
  });

  it("OpenCode: OPENCODE_CONFIG_CONTENT with oauth off", () => {
    const env = opencode.env({
      model: "@cf/qwen/qwen3.8-27b",
      autoApprove: true,
      gatewayHost: "gw.example.com",
      mcp,
    });
    expect(JSON.parse(env["OPENCODE_CONFIG_CONTENT"] ?? "")).toEqual({
      mcp: {
        docs: {
          type: "remote",
          url: "https://docs.example.com/mcp",
          oauth: false,
          enabled: true,
        },
      },
    });
    expect(
      opencode.env({
        model: "x",
        autoApprove: true,
        gatewayHost: "gw.example.com",
        mcp: [],
      }),
    ).not.toHaveProperty("OPENCODE_CONFIG_CONTENT");
  });
});

const piGeminiLaunch = (model: string) => ({
  model,
  autoApprove: true,
  gatewayHost: "gw.example.com",
  mcp: [{ id: "docs", url: "https://docs.example.com/mcp" }],
});

describe("Pi and Gemini CLI definitions", () => {
  it("Pi: a Workers AI provider in models.json via its own gateway domain", async () => {
    const { pi } = await import("../../src/agents/pi");
    const [file] = pi.setupFiles(piGeminiLaunch("@cf/qwen/qwen3.8-27b"));
    expect(file?.path).toBe("/root/.pi/agent/models.json");
    expect(JSON.parse(file?.content ?? "")).toMatchObject({
      providers: {
        "workers-ai-gateway": {
          baseUrl: "https://gw.example.com/workers-ai/v1",
          api: "openai-completions",
          apiKey: "provided-by-worker",
        },
      },
    });
    expect(pi.resumeCommand(piGeminiLaunch("@cf/qwen/qwen3.8-27b"))).toEqual([
      "pi",
      "--continue",
      "--provider",
      "workers-ai-gateway",
      "--model",
      "@cf/qwen/qwen3.8-27b",
    ]);
  });

  it("Gemini CLI: gateway base URL, placeholder key, pre-seeded trust and auth, MCP via httpUrl", async () => {
    const { gemini } = await import("../../src/agents/gemini");
    const geminiCtx = piGeminiLaunch("gemini-4-argon");
    expect(gemini.env(geminiCtx)).toMatchObject({
      GOOGLE_GEMINI_BASE_URL: "https://gw.example.com/google-ai-studio",
      GEMINI_API_KEY: "provided-by-worker",
    });
    const files = Object.fromEntries(
      gemini
        .setupFiles(geminiCtx)
        .map((f): [string, unknown] => [f.path, JSON.parse(f.content)]),
    );
    expect(files["/root/.gemini/trustedFolders.json"]).toEqual({
      "/workspace": "TRUST_FOLDER",
    });
    expect(files["/root/.gemini/settings.json"]).toMatchObject({
      security: { auth: { selectedType: "gemini-api-key" } },
      general: { enableAutoUpdate: false },
      mcpServers: { docs: { httpUrl: "https://docs.example.com/mcp" } },
    });
    expect(gemini.resumeCommand(geminiCtx)).toEqual([
      "gemini",
      "--model",
      "gemini-4-argon",
      "--yolo",
      "--resume",
      "latest",
    ]);
  });
});

describe("gateway hosts", () => {
  it("are <subdomain>.<GATEWAY_DOMAIN>, and a bad domain fails clearly", async () => {
    const { gatewayHost } = await import("../../src/agents");
    const { codex: codexAgent } = await import("../../src/agents/codex");
    expect(gatewayHost(codexAgent, " Example.COM. ")).toBe("codex.example.com");
    expect(() => gatewayHost(codexAgent, "")).toThrow("isn't a domain");
    expect(() => gatewayHost(codexAgent, "https://example.com")).toThrow(
      "isn't a domain",
    );
  });
});
