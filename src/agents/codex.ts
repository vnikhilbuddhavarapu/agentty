import type { AgentDefinition, LaunchContext } from "./types";

function cliArgs(ctx: LaunchContext): string[] {
  return [
    "--model",
    ctx.model,
    // Codex's own command sandbox does not work inside the container, which is
    // the boundary instead.
    ...(ctx.autoApprove ? ["--dangerously-bypass-approvals-and-sandbox"] : []),
    // Overrides rather than config.toml edits, so the agent's own file stays its own.
    ...ctx.mcp.flatMap((s) => [
      "-c",
      `mcp_servers.${s.id}.url=${JSON.stringify(s.url)}`,
    ]),
  ];
}

// A custom provider skips the ChatGPT sign-in screen and sends no API key; the
// outbound handler adds the Access service token.
const configToml = (
  gatewayHost: string,
) => `model_provider = "cloudflare-ai-gateway"
check_for_update_on_startup = false

[model_providers.cloudflare-ai-gateway]
name = "Cloudflare AI Gateway"
base_url = "https://${gatewayHost}/openai"
wire_api = "responses"

[analytics]
enabled = false

[features]
plugins = false

[tui]
screen_reader_detection_done = true

[projects."/workspace"]
trust_level = "trusted"
`;

export const codex: AgentDefinition = {
  id: "codex",
  displayName: "Codex",
  description: "OpenAI's coding agent CLI, powered by GPT-6.",
  accentColor: "#10A37F",
  image: "codex",
  models: [
    { id: "gpt-6.2-astra", label: "GPT-6.2 Astra" },
    { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", default: true },
    { id: "gpt-6-luna", label: "GPT-6 Luna" },
  ],
  gateway: { subdomain: "codex", pathPrefixes: ["/openai/"] },

  env: () => ({}),

  setupFiles: (ctx) => [
    { path: "/root/.codex/config.toml", content: configToml(ctx.gatewayHost) },
  ],

  resumeAppliesModel: true,

  launchCommand: (ctx) => ["codex", ...cliArgs(ctx)],

  // With no previous session, `resume --last` starts a new one.
  resumeCommand: (ctx) => ["codex", "resume", "--last", ...cliArgs(ctx)],
};
