import type { AgentModel } from "../shared/api";

export interface LaunchContext {
  model: string;
  /** Skip the agent's own permission prompts; the container is the boundary. */
  autoApprove: boolean;
  /**
   * MCP servers the agent may use: URLs only. The outbound handler adds each
   * user's credentials, so agents must not run their own MCP login flows.
   */
  mcp: { id: string; url: string }[];
  /** This agent's AI Gateway custom domain, e.g. claude-code.example.com. */
  gatewayHost: string;
}

export interface SetupFile {
  path: string;
  content: string;
  /** Rewrite on every launch (generated config), instead of only when missing. */
  overwrite?: boolean;
}

export interface AgentDefinition {
  id: string;
  displayName: string;
  description: string;
  accentColor: string;
  /** Key in `containers[].images` in wrangler.jsonc. */
  image: string;
  models: AgentModel[];
  /** The agent's gateway custom domain and the paths it may call there. */
  /** Host is `<subdomain>.<GATEWAY_DOMAIN>` (a custom domain on the AI gateway). */
  gateway: { subdomain: string; pathPrefixes: string[] };
  /** Session environment. Placeholders only: real credentials never enter the sandbox. */
  env(ctx: LaunchContext): Record<string, string>;
  /** Written once per container, before the first launch, if missing. */
  setupFiles(ctx: LaunchContext): SetupFile[];
  launchCommand(ctx: LaunchContext): string[];
  /** Continues the last conversation, or starts fresh when there is none. */
  resumeCommand(ctx: LaunchContext): string[];
  /** Whether resumeCommand applies ctx.model; if not, a model switch starts a new conversation. */
  resumeAppliesModel: boolean;
}
