import type { AgentDefinition, LaunchContext } from "./types";

function cliArgs(ctx: LaunchContext): string[] {
  return ["--model", ctx.model, ...(ctx.autoApprove ? ["--yolo"] : [])];
}

/**
 * Gemini CLI 0.71.1 (checked in a container): GOOGLE_GEMINI_BASE_URL points it
 * at the gateway's Google AI Studio route with a placeholder key. Two first-run
 * screens are skipped by pre-seeding: folder trust (trustedFolders.json) and
 * the auth-method dialog (security.auth.selectedType). `--resume latest` with
 * no history starts a new session.
 */
export const gemini: AgentDefinition = {
  id: "gemini",
  displayName: "Gemini CLI",
  description: "Google's open source coding agent, powered by Gemini 4.",
  accentColor: "#4285F4",
  image: "gemini",
  models: [
    // gemini-4-neon isn't covered by Unified Billing (gateway 403, code 2049).
    { id: "gemini-4-argon", label: "Gemini 4 Argon", default: true },
    { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
    { id: "gemini-4-carbon", label: "Gemini 4 Carbon" },
  ],
  gateway: { subdomain: "gemini", pathPrefixes: ["/google-ai-studio/"] },

  env: (ctx) => ({
    GOOGLE_GEMINI_BASE_URL: `https://${ctx.gatewayHost}/google-ai-studio`,
    // Gemini CLI needs a key; the outbound handler removes it.
    GEMINI_API_KEY: "provided-by-worker",
    GEMINI_TELEMETRY_ENABLED: "false",
  }),

  setupFiles: (ctx) => [
    {
      path: "/root/.gemini/trustedFolders.json",
      content: JSON.stringify({ "/workspace": "TRUST_FOLDER" }),
    },
    // Generated each launch (MCP servers change); "httpUrl" is Gemini CLI's
    // Streamable HTTP transport, and the Worker adds credentials.
    {
      path: "/root/.gemini/settings.json",
      overwrite: true,
      content: JSON.stringify({
        security: { auth: { selectedType: "gemini-api-key" } },
        // Keep the pinned version: a self-update would change the image's CLI
        // behind our back (npm is reachable on the default allowlist).
        general: {
          enableAutoUpdate: false,
          enableAutoUpdateNotification: false,
        },
        privacy: { usageStatisticsEnabled: false },
        telemetry: { enabled: false },
        ...(ctx.mcp.length > 0
          ? {
              mcpServers: Object.fromEntries(
                ctx.mcp.map((s) => [s.id, { httpUrl: s.url }]),
              ),
            }
          : {}),
      }),
    },
  ],

  resumeAppliesModel: true,

  launchCommand: (ctx) => ["gemini", ...cliArgs(ctx)],

  resumeCommand: (ctx) => ["gemini", ...cliArgs(ctx), "--resume", "latest"],
};
