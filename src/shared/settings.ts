/** Sandbox and owner settings, validated at the API boundary (shared with the UI). */

export type NetworkMode = "locked" | "allowlist" | "open";
export const NETWORK_MODES: readonly NetworkMode[] = [
  "locked",
  "allowlist",
  "open",
];

export const INSTANCE_TYPES = [
  "lite",
  "basic",
  "standard-1",
  "standard-2",
  "standard-3",
  "standard-4",
] as const;
export type InstanceType = (typeof INSTANCE_TYPES)[number];

export const IDLE_MINUTES = [5, 15, 30, 60] as const;
export const MAX_ALLOWLIST = 50;

export interface NetworkSettings {
  mode: NetworkMode;
  /** Exact hosts, or "*.example.com" for a domain and its subdomains. */
  allowlist: string[];
}

export interface SandboxSettings {
  network: NetworkSettings;
  autoApprove: boolean;
  idleMinutes: number;
  instance: InstanceType;
  /** MCP servers (by id) turned off for this sandbox; all ready servers are on by default. */
  mcpDisabled: string[];
  /** Back up to R2 each time the sandbox goes to sleep (off by default). */
  autoBackup: boolean;
}

export interface AgentModelPolicy {
  enabled: string[];
  default: string;
}

export interface OwnerConfig {
  /** Settings a sandbox starts with until its user changes them. */
  defaults: SandboxSettings;
  limits: { maxIdleMinutes: number; instances: InstanceType[] };
  /** Per agent id; agents without an entry offer all their models. */
  models: Record<string, AgentModelPolicy>;
  mcp: { allowUserServers: boolean };
}

/** GET /api/config: the owner config plus every agent's full model list. */
export interface ConfigResponse {
  config: OwnerConfig;
  catalog: {
    id: string;
    displayName: string;
    models: { id: string; label: string }[];
  }[];
}

export const DEFAULT_ALLOWLIST: readonly string[] = [
  "github.com",
  "codeload.github.com",
  "objects.githubusercontent.com",
  "registry.npmjs.org",
  "pypi.org",
  "files.pythonhosted.org",
];

export const DEFAULT_CONFIG: OwnerConfig = {
  defaults: {
    network: { mode: "allowlist", allowlist: [...DEFAULT_ALLOWLIST] },
    autoApprove: true,
    idleMinutes: 5,
    instance: "standard-3",
    mcpDisabled: [],
    autoBackup: false,
  },
  limits: {
    maxIdleMinutes: 60,
    instances: ["standard-1", "standard-2", "standard-3"],
  },
  models: {},
  mcp: { allowUserServers: true },
};

const HOST = /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Lower-cases and trims; null if not a valid host or "*.domain" pattern. */
export function normalizeHost(value: string): string | null {
  const host = value.trim().toLowerCase().replace(/\.$/, "");
  return host.length <= 253 && HOST.test(host) ? host : null;
}

export function hostAllowed(
  host: string,
  allowlist: readonly string[],
): boolean {
  return allowlist.some((entry) =>
    entry.startsWith("*.")
      ? host === entry.slice(2) || host.endsWith(entry.slice(1))
      : host === entry,
  );
}

const isNetworkMode = (v: unknown): v is NetworkMode =>
  NETWORK_MODES.some((m) => m === v);
const isInstanceType = (v: unknown): v is InstanceType =>
  INSTANCE_TYPES.some((i) => i === v);
const isIdleMinutes = (v: unknown): v is number =>
  IDLE_MINUTES.some((m) => m === v);

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function parseNetwork(v: unknown): Result<NetworkSettings> {
  if (!isRecord(v)) return { ok: false, error: "network must be an object" };
  const mode = v["mode"];
  if (!isNetworkMode(mode)) {
    return {
      ok: false,
      error: `network.mode must be one of ${NETWORK_MODES.join(", ")}`,
    };
  }
  const list = v["allowlist"];
  if (!Array.isArray(list) || list.length > MAX_ALLOWLIST) {
    return {
      ok: false,
      error: `network.allowlist must be a list of at most ${MAX_ALLOWLIST} hosts`,
    };
  }
  const hosts: string[] = [];
  for (const entry of list as unknown[]) {
    const host = typeof entry === "string" ? normalizeHost(entry) : null;
    if (!host)
      return { ok: false, error: `"${String(entry)}" isn't a valid host` };
    if (!hosts.includes(host)) hosts.push(host);
  }
  return { ok: true, value: { mode, allowlist: hosts } };
}

/** Validates a sandbox's settings against the owner's limits. */
export function parseSandboxSettings(
  input: unknown,
  limits: OwnerConfig["limits"],
): Result<SandboxSettings> {
  if (!isRecord(input)) return { ok: false, error: "Send a settings object" };
  const network = parseNetwork(input["network"]);
  if (!network.ok) return network;
  const { autoApprove, idleMinutes, instance } = input;
  if (typeof autoApprove !== "boolean") {
    return { ok: false, error: "autoApprove must be true or false" };
  }
  if (!isIdleMinutes(idleMinutes) || idleMinutes > limits.maxIdleMinutes) {
    const allowed = IDLE_MINUTES.filter((m) => m <= limits.maxIdleMinutes);
    return {
      ok: false,
      error: `idleMinutes must be one of ${allowed.join(", ")}`,
    };
  }
  if (!isInstanceType(instance) || !limits.instances.includes(instance)) {
    return {
      ok: false,
      error: `instance must be one of ${limits.instances.join(", ")}`,
    };
  }
  const disabledIn: unknown = input["mcpDisabled"] ?? [];
  const mcpDisabled = Array.isArray(disabledIn)
    ? (disabledIn as unknown[]).filter(
        (id): id is string =>
          typeof id === "string" && /^[a-z0-9-]{1,40}$/.test(id),
      )
    : null;
  if (!mcpDisabled) {
    return { ok: false, error: "mcpDisabled must be a list of server ids" };
  }
  return {
    ok: true,
    value: {
      network: network.value,
      autoApprove,
      idleMinutes,
      instance,
      mcpDisabled: [...new Set(mcpDisabled)],
      autoBackup: input["autoBackup"] === true,
    },
  };
}

/** Validates the owner's config; `agentModels` lists each agent's known model ids. */
export function parseOwnerConfig(
  input: unknown,
  agentModels: Record<string, string[]>,
): Result<OwnerConfig> {
  if (!isRecord(input)) return { ok: false, error: "Send a config object" };
  const limitsIn = input["limits"];
  if (!isRecord(limitsIn))
    return { ok: false, error: "limits must be an object" };
  const maxIdle = limitsIn["maxIdleMinutes"];
  if (!isIdleMinutes(maxIdle)) {
    return {
      ok: false,
      error: `limits.maxIdleMinutes must be one of ${IDLE_MINUTES.join(", ")}`,
    };
  }
  const instancesIn = limitsIn["instances"];
  const picked: unknown[] = Array.isArray(instancesIn) ? instancesIn : [];
  const valid = picked.filter(isInstanceType);
  if (valid.length === 0 || valid.length !== picked.length) {
    return {
      ok: false,
      error: "limits.instances must list at least one instance type",
    };
  }
  const limits = { maxIdleMinutes: maxIdle, instances: [...new Set(valid)] };
  const defaults = parseSandboxSettings(input["defaults"], limits);
  if (!defaults.ok) return { ok: false, error: `defaults: ${defaults.error}` };

  const modelsIn = input["models"];
  if (!isRecord(modelsIn))
    return { ok: false, error: "models must be an object" };
  const models: Record<string, AgentModelPolicy> = {};
  for (const [agentId, policy] of Object.entries(modelsIn)) {
    const known = agentModels[agentId];
    if (!known) return { ok: false, error: `Unknown agent "${agentId}"` };
    const enabledIn: unknown = isRecord(policy) ? policy["enabled"] : null;
    const def: unknown = isRecord(policy) ? policy["default"] : null;
    if (!Array.isArray(enabledIn) || typeof def !== "string") {
      return {
        ok: false,
        error: `models.${agentId} needs enabled[] and default`,
      };
    }
    const enabled = (enabledIn as unknown[]).filter(
      (m): m is string => typeof m === "string" && known.includes(m),
    );
    if (enabled.length === 0 || !enabled.includes(def)) {
      return {
        ok: false,
        error: `models.${agentId}: enable at least one model, including the default`,
      };
    }
    models[agentId] = { enabled, default: def };
  }

  const mcpIn = input["mcp"];
  if (!isRecord(mcpIn) || typeof mcpIn["allowUserServers"] !== "boolean") {
    return { ok: false, error: "mcp.allowUserServers must be true or false" };
  }
  return {
    ok: true,
    value: {
      defaults: defaults.value,
      limits,
      models,
      mcp: { allowUserServers: mcpIn["allowUserServers"] },
    },
  };
}
