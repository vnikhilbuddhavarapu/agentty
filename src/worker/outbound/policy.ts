import type { AgentDefinition } from "../../agents/types";
import { hostAllowed, type NetworkSettings } from "../../shared/settings";

export type Decision =
  | { kind: "gateway" }
  | { kind: "allow" }
  | { kind: "deny"; status: 403; message: string };

/**
 * Egress policy. The agent's own gateway is always reachable;
 * "locked" allows nothing else, "allowlist" allows listed hosts, "open" allows
 * any host. Every mode is HTTPS-only.
 */
export function decide(
  url: URL,
  agent: AgentDefinition,
  network: NetworkSettings,
  gatewayHost: string,
): Decision {
  if (url.protocol !== "https:") {
    return {
      kind: "deny",
      status: 403,
      message: `${url.hostname} is reachable only over HTTPS`,
    };
  }
  if (
    url.hostname === gatewayHost &&
    agent.gateway.pathPrefixes.some((prefix) => url.pathname.startsWith(prefix))
  ) {
    return { kind: "gateway" };
  }
  if (
    network.mode === "open" ||
    (network.mode === "allowlist" &&
      hostAllowed(url.hostname, network.allowlist))
  ) {
    return { kind: "allow" };
  }
  return {
    kind: "deny",
    status: 403,
    message:
      network.mode === "locked"
        ? `${url.hostname} is blocked: this sandbox's network is locked to the AI gateway`
        : `${url.hostname} is not on this sandbox's allowlist`,
  };
}
