import type { AgentDefinition, LaunchContext } from "./types";

// Claude Code requires a key to start; the outbound handler removes it.
// At most 20 characters, so Claude's approval entry matches the whole key.
const PLACEHOLDER_KEY = "provided-by-worker";

/** Generated per launch; passed with --mcp-config so ~/.claude.json stays the agent's own. */
const MCP_CONFIG = "/root/.agentty/claude-mcp.json";

function cliArgs(ctx: LaunchContext): string[] {
  return [
    "--model",
    ctx.model,
    ...(ctx.autoApprove ? ["--dangerously-skip-permissions"] : []),
    ...(ctx.mcp.length > 0 ? ["--mcp-config", MCP_CONFIG] : []),
  ];
}

// Pre-seeds checked against the pinned CLI: they skip onboarding,
// folder trust, the API-key confirmation and the bypass-permissions warning.
export const claudeCode: AgentDefinition = {
  id: "claude-code",
  displayName: "Claude Code",
  description: "Anthropic's agentic coding tool, in your terminal.",
  accentColor: "#D97757",
  image: "claude-code",
  models: [
    { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", default: true },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
  ],
  gateway: { subdomain: "claude-code", pathPrefixes: ["/anthropic/"] },

  env: (ctx) => ({
    ANTHROPIC_BASE_URL: `https://${ctx.gatewayHost}/anthropic`,
    ANTHROPIC_API_KEY: PLACEHOLDER_KEY,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    IS_SANDBOX: "1",
  }),

  setupFiles: (ctx) => [
    {
      path: "/root/.claude.json",
      content: JSON.stringify({
        hasCompletedOnboarding: true,
        customApiKeyResponses: { approved: [PLACEHOLDER_KEY], rejected: [] },
        projects: { "/workspace": { hasTrustDialogAccepted: true } },
      }),
    },
    {
      path: "/root/.claude/settings.json",
      content: JSON.stringify(
        ctx.autoApprove ? { skipDangerousModePermissionPrompt: true } : {},
      ),
    },
    // Only with servers; without them --mcp-config isn't passed (see cliArgs).
    // "type": "http" is required for URL servers (Claude Code MCP docs).
    ...(ctx.mcp.length > 0
      ? [
          {
            path: MCP_CONFIG,
            overwrite: true,
            content: JSON.stringify({
              mcpServers: Object.fromEntries(
                ctx.mcp.map((s) => [s.id, { type: "http", url: s.url }]),
              ),
            }),
          },
        ]
      : []),
  ],

  resumeAppliesModel: true,

  launchCommand: (ctx) => ["claude", ...cliArgs(ctx)],

  // `claude --continue` exits with an error when there is no conversation yet.
  resumeCommand: (ctx) => [
    "sh",
    "-c",
    'claude --continue "$@" || exec claude "$@"',
    "claude",
    ...cliArgs(ctx),
  ],
};
