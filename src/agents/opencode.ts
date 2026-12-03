import type { AgentDefinition, LaunchContext } from "./types";

const PROVIDER = "workers-ai-gateway";

const MODELS = [
  { id: "@cf/qwen/qwen3.8-27b", label: "Qwen 3.8 27B", default: true },
  {
    id: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
    label: "DeepSeek V4.1 Flash",
  },
  { id: "@cf/zai-org/glm-5.3", label: "GLM-5.3" },
  { id: "@cf/google/gemma-4-26b-a4b-it", label: "Gemma 4 26B" },
];

function modelArg(ctx: LaunchContext): string[] {
  return ["--model", `${PROVIDER}/${ctx.model}`];
}

// The built-in AI Gateway provider has no Workers AI models (I-03), so a custom
// OpenAI-compatible provider points at the gateway's Workers AI route.
function config(ctx: LaunchContext): string {
  return JSON.stringify({
    $schema: "https://opencode.ai/config.json",
    share: "disabled",
    autoupdate: false,
    disabled_providers: ["opencode"],
    enabled_providers: [PROVIDER],
    provider: {
      [PROVIDER]: {
        npm: "@ai-sdk/openai-compatible",
        name: "Workers AI via AI Gateway",
        options: {
          baseURL: `https://${ctx.gatewayHost}/workers-ai/v1`,
          // OpenCode needs a key; the outbound handler removes it.
          apiKey: "provided-by-worker",
        },
        models: Object.fromEntries(
          MODELS.map((m) => [m.id, { name: m.label, tool_call: true }]),
        ),
      },
    },
    ...(ctx.autoApprove
      ? { permission: { edit: "allow", bash: "allow", webfetch: "allow" } }
      : {}),
  });
}

export const opencode: AgentDefinition = {
  id: "opencode",
  displayName: "OpenCode",
  description: "The open source coding agent, on Workers AI models.",
  accentColor: "#A1A1AA",
  image: "opencode",
  models: MODELS,
  gateway: { subdomain: "opencode", pathPrefixes: ["/workers-ai/"] },

  env: (ctx) => ({
    // Merged over opencode.json; "oauth": false because the Worker adds credentials.
    ...(ctx.mcp.length > 0
      ? {
          OPENCODE_CONFIG_CONTENT: JSON.stringify({
            mcp: Object.fromEntries(
              ctx.mcp.map((s) => [
                s.id,
                { type: "remote", url: s.url, oauth: false, enabled: true },
              ]),
            ),
          }),
        }
      : {}),
    OPENCODE_DISABLE_MODELS_FETCH: "1",
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_DISABLE_DEFAULT_PLUGINS: "1",
    OPENCODE_DISABLE_LSP_DOWNLOAD: "1",
    OPENCODE_DISABLE_SHARE: "1",
  }),

  setupFiles: (ctx) => [
    { path: "/root/.config/opencode/opencode.json", content: config(ctx) },
  ],

  // `--continue` reopens the last session on that session's own model.
  resumeAppliesModel: false,

  launchCommand: (ctx) => ["opencode", ...modelArg(ctx)],

  // With no previous session, `--continue` opens a new one.
  resumeCommand: (ctx) => ["opencode", "--continue", ...modelArg(ctx)],
};
