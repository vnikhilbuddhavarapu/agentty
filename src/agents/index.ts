import { claudeCode } from "./claude-code";
import { codex } from "./codex";
import { gemini } from "./gemini";
import { opencode } from "./opencode";
import { pi } from "./pi";
import type { AgentDefinition } from "./types";

export const agents: readonly AgentDefinition[] = [
  claudeCode,
  codex,
  opencode,
  pi,
  gemini,
];

export function getAgent(id: string): AgentDefinition | undefined {
  return agents.find((agent) => agent.id === id);
}

export function defaultModel(agent: AgentDefinition): string {
  const model = agent.models.find((m) => m.default) ?? agent.models[0];
  if (!model) {
    throw new Error(`Agent "${agent.id}" has no models`);
  }
  return model.id;
}

/** `<subdomain>.<GATEWAY_DOMAIN>`, e.g. claude-code.example.com. */
export function gatewayHost(agent: AgentDefinition, domain: string): string {
  const clean = domain
    .trim()
    .toLowerCase()
    .replace(/^\.+|\.+$/g, "");
  if (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(clean)) {
    throw new Error(
      `GATEWAY_DOMAIN "${domain}" isn't a domain. Set it in wrangler.jsonc vars (e.g. "example.com" for claude-code.example.com).`,
    );
  }
  return `${agent.gateway.subdomain}.${clean}`;
}
