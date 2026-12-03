import type { AgentDefinition, LaunchContext } from "./types";

const PROVIDER = "workers-ai-gateway";

// Same Workers AI models as OpenCode (owner choice).
const MODELS = [
  { id: "@cf/qwen/qwen3.8-27b", label: "Qwen 3.8 27B", default: true },
  {
    id: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
    label: "DeepSeek V4.1 Flash",
  },
  { id: "@cf/zai-org/glm-5.3", label: "GLM-5.3" },
  { id: "@cf/google/gemma-4-26b-a4b-it", label: "Gemma 4 26B" },
];

const cliArgs = (ctx: LaunchContext) => [
  "--provider",
  PROVIDER,
  "--model",
  ctx.model,
];

/**
 * Pi reads custom OpenAI-compatible providers from ~/.pi/agent/models.json
 * (its docs: "configure a compatible endpoint"). Verified on 0.87.1: it opens
 * straight to its prompt. Pi has no MCP support, so MCP servers don't apply.
 */
export const pi: AgentDefinition = {
  id: "pi",
  displayName: "Pi",
  description: "A minimal, extensible coding agent, on Workers AI models.",
  accentColor: "#A1A1AA",
  image: "pi",
  models: MODELS,
  gateway: { subdomain: "pi", pathPrefixes: ["/workers-ai/"] },

  env: () => ({}),

  setupFiles: (ctx) => [
    {
      path: "/root/.pi/agent/models.json",
      overwrite: true,
      content: JSON.stringify({
        providers: {
          [PROVIDER]: {
            baseUrl: `https://${ctx.gatewayHost}/workers-ai/v1`,
            api: "openai-completions",
            // Pi needs a key; the outbound handler removes it.
            apiKey: "provided-by-worker",
            models: MODELS.map((m) => ({ id: m.id, name: m.label })),
          },
        },
      }),
    },
  ],

  resumeAppliesModel: true,

  launchCommand: (ctx) => ["pi", ...cliArgs(ctx)],

  resumeCommand: (ctx) => ["pi", "--continue", ...cliArgs(ctx)],
};
