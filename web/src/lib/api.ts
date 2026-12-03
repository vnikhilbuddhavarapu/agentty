import type {
  AgentsResponse,
  ErrorBody,
  EventsResponse,
  Me,
  SessionsResponse,
  SnapshotsResponse,
} from "@shared/api";
import type {
  McpDetectResponse,
  McpListResponse,
  McpServer,
} from "@shared/mcp";
import type {
  ConfigResponse,
  OwnerConfig,
  SandboxSettings,
} from "@shared/settings";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type Guard<T> = (value: unknown) => value is T;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const isErrorBody: Guard<ErrorBody> = (value): value is ErrorBody =>
  isObject(value) &&
  isObject(value["error"]) &&
  typeof value["error"]["code"] === "string" &&
  typeof value["error"]["message"] === "string";

const isMe: Guard<Me> = (value): value is Me =>
  isObject(value) &&
  typeof value["email"] === "string" &&
  typeof value["uid"] === "string";

const isAgentsResponse: Guard<AgentsResponse> = (
  value,
): value is AgentsResponse =>
  isObject(value) &&
  Array.isArray(value["agents"]) &&
  value["agents"].every(
    (agent) =>
      isObject(agent) &&
      typeof agent["id"] === "string" &&
      Array.isArray(agent["models"]),
  );

const isSessionsResponse: Guard<SessionsResponse> = (
  value,
): value is SessionsResponse =>
  isObject(value) &&
  Array.isArray(value["sessions"]) &&
  value["sessions"].every(
    (s) =>
      isObject(s) &&
      typeof s["name"] === "string" &&
      typeof s["label"] === "string",
  );

const isSnapshotsResponse: Guard<SnapshotsResponse> = (
  value,
): value is SnapshotsResponse =>
  isObject(value) &&
  Array.isArray(value["snapshots"]) &&
  typeof value["running"] === "boolean";

const isEventsResponse: Guard<EventsResponse> = (
  value,
): value is EventsResponse => isObject(value) && Array.isArray(value["events"]);

// The Worker validates both on write; reads come straight from it.
const isConfigResponse: Guard<ConfigResponse> = (
  value,
): value is ConfigResponse =>
  isObject(value) &&
  isObject(value["config"]) &&
  isObject(value["config"]["limits"]) &&
  Array.isArray(value["catalog"]);

const isSandboxSettings: Guard<SandboxSettings> = (
  value,
): value is SandboxSettings =>
  isObject(value) &&
  isObject(value["network"]) &&
  typeof value["autoApprove"] === "boolean";

const isMcpList: Guard<McpListResponse> = (value): value is McpListResponse =>
  isObject(value) &&
  Array.isArray(value["servers"]) &&
  typeof value["isOwner"] === "boolean";

async function getJson<T>(path: string, guard: Guard<T>): Promise<T> {
  const response = await fetch(path, {
    headers: { accept: "application/json" },
    credentials: "same-origin",
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (isErrorBody(body)) {
      throw new ApiError(response.status, body.error.code, body.error.message);
    }
    throw new ApiError(response.status, "http_error", response.statusText);
  }
  if (!guard(body)) {
    throw new ApiError(
      response.status,
      "bad_response",
      `Unexpected response from ${path}`,
    );
  }
  return body;
}

async function send(
  method: "POST" | "DELETE" | "PATCH" | "PUT",
  path: string,
  body?: unknown,
): Promise<unknown> {
  // Same-origin fetch sends Origin, which the Worker checks on state changes.
  const response = await fetch(path, {
    method,
    headers: {
      accept: "application/json",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    credentials: "same-origin",
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const error: unknown = await response.json().catch(() => null);
    throw isErrorBody(error)
      ? new ApiError(response.status, error.error.code, error.error.message)
      : new ApiError(response.status, "http_error", response.statusText);
  }
  return response.json().catch(() => null);
}

const isDetect = (v: unknown): v is McpDetectResponse =>
  isObject(v) &&
  (v["auth"] === "none" || v["auth"] === "headers" || v["auth"] === "oauth");

export interface BackupItem {
  key: string;
  agentId: string;
  email: string;
  size: number;
  createdAt: number;
}

const isBackups = (v: unknown): v is { backups: BackupItem[] } =>
  isObject(v) && Array.isArray(v["backups"]);

const isMcpServer = (v: unknown): v is McpServer =>
  isObject(v) && typeof v["id"] === "string" && typeof v["url"] === "string";

export const api = {
  me: () => getJson("/api/me", isMe),
  agents: () => getJson("/api/agents", isAgentsResponse),
  stopAgent: (agentId: string) =>
    send("POST", `/api/agents/${encodeURIComponent(agentId)}/stop`),
  stopAll: () => send("POST", "/api/sandboxes/stop"),
  sessions: (agentId: string) =>
    getJson(
      `/api/agents/${encodeURIComponent(agentId)}/sessions`,
      isSessionsResponse,
    ),
  closeSession: (agentId: string, name: string) =>
    send(
      "DELETE",
      `/api/agents/${encodeURIComponent(agentId)}/sessions/${name}`,
    ),
  mcp: () => getJson("/api/mcp", isMcpList),
  detectMcp: async (url: string): Promise<McpDetectResponse> => {
    const body = await send("POST", "/api/mcp/detect", { url });
    if (!isDetect(body)) throw new Error("Unexpected response from the server");
    return body;
  },
  addMcp: async (
    server: Omit<McpServer, "id"> & {
      oauthClient?: { clientId: string; clientSecret?: string };
    },
  ): Promise<McpServer> => {
    const created = await send("POST", "/api/mcp", server);
    if (!isMcpServer(created))
      throw new Error("Unexpected response from the server");
    return created;
  },
  removeMcp: (id: string) =>
    send("DELETE", `/api/mcp/${encodeURIComponent(id)}`),
  setMcpCredentials: (id: string, values: Record<string, string>) =>
    send("PUT", `/api/mcp/${encodeURIComponent(id)}/credentials`, { values }),
  clearMcpCredentials: (id: string) =>
    send("DELETE", `/api/mcp/${encodeURIComponent(id)}/credentials`),
  clipboard: async (agentId: string) => {
    const body = await getJson(
      `/api/agents/${encodeURIComponent(agentId)}/clipboard`,
      (v): v is { text: string } =>
        isObject(v) && typeof v["text"] === "string",
    );
    return body.text;
  },
  backups: (agentId: string) =>
    getJson(`/api/agents/${encodeURIComponent(agentId)}/backups`, isBackups),
  restartAgent: (agentId: string) =>
    send("POST", `/api/agents/${encodeURIComponent(agentId)}/restart`),
  backupNow: (agentId: string) =>
    send("POST", `/api/agents/${encodeURIComponent(agentId)}/backups`),
  restoreBackup: (agentId: string, key: string) =>
    send("POST", `/api/agents/${encodeURIComponent(agentId)}/backups/restore`, {
      key,
    }),
  deleteBackup: (agentId: string, key: string) =>
    send(
      "DELETE",
      `/api/agents/${encodeURIComponent(agentId)}/backups?key=${encodeURIComponent(key)}`,
    ),
  adminBackups: () => getJson("/api/admin/backups", isBackups),
  adminDeleteBackup: (key: string) =>
    send("DELETE", `/api/admin/backups?key=${encodeURIComponent(key)}`),
  config: () => getJson("/api/config", isConfigResponse),
  putConfig: (config: OwnerConfig) => send("PUT", "/api/config", config),
  settings: (agentId: string) =>
    getJson(
      `/api/agents/${encodeURIComponent(agentId)}/settings`,
      isSandboxSettings,
    ),
  putSettings: (agentId: string, settings: SandboxSettings) =>
    send(
      "PUT",
      `/api/agents/${encodeURIComponent(agentId)}/settings`,
      settings,
    ),
  snapshots: (agentId: string) =>
    getJson(
      `/api/agents/${encodeURIComponent(agentId)}/snapshots`,
      isSnapshotsResponse,
    ),
  snapshotNow: (agentId: string) =>
    send("POST", `/api/agents/${encodeURIComponent(agentId)}/snapshots`),
  restore: (agentId: string, snapshotId: string) =>
    send(
      "POST",
      `/api/agents/${encodeURIComponent(agentId)}/snapshots/${encodeURIComponent(snapshotId)}/restore`,
    ),
  reset: (agentId: string) =>
    send("POST", `/api/agents/${encodeURIComponent(agentId)}/reset`),
  events: (agentId: string) =>
    getJson(
      `/api/agents/${encodeURIComponent(agentId)}/events`,
      isEventsResponse,
    ),
  labelSession: (agentId: string, name: string, label: string) =>
    send(
      "PATCH",
      `/api/agents/${encodeURIComponent(agentId)}/sessions/${name}`,
      {
        label,
      },
    ),
};
