import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./api";
import type { McpServer } from "@shared/mcp";
import type { OwnerConfig, SandboxSettings } from "@shared/settings";

export const queryKeys = {
  me: ["me"] as const,
  agents: ["agents"] as const,
  sessions: (agentId: string) => ["sessions", agentId] as const,
  snapshots: (agentId: string) => ["snapshots", agentId] as const,
  events: (agentId: string) => ["events", agentId] as const,
  config: ["config"] as const,
  mcp: ["mcp"] as const,
  backups: (agentId: string) => ["backups", agentId] as const,
  adminBackups: ["adminBackups"] as const,
  settings: (agentId: string) => ["settings", agentId] as const,
};

function retryUnlessClientError(failureCount: number, error: Error): boolean {
  if (error instanceof ApiError && error.status < 500) return false;
  return failureCount < 2;
}

export function useMe() {
  return useQuery({
    queryKey: queryKeys.me,
    queryFn: api.me,
    retry: retryUnlessClientError,
    staleTime: Infinity,
  });
}

export function useAgents() {
  return useQuery({
    queryKey: queryKeys.agents,
    queryFn: api.agents,
    retry: retryUnlessClientError,
    // Statuses change as sandboxes start and stop; refresh when the page is revisited.
    refetchOnMount: "always",
  });
}

/** Stops one sandbox (agentId) or all of them (undefined), then refreshes the cards. */
export function useStopSandboxes() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (agentId?: string) =>
      agentId === undefined ? api.stopAll() : api.stopAgent(agentId),
    meta: { success: "Saved and stopped", error: "Couldn't stop" },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.agents }),
  });
}

/** The sandbox's terminal tabs; refreshed when a terminal connects or tabs change. */
export function useSessions(agentId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.sessions(agentId),
    queryFn: () => api.sessions(agentId),
    enabled,
    retry: retryUnlessClientError,
  });
}

export function useSessionActions(agentId: string) {
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: queryKeys.sessions(agentId) });
  return {
    close: useMutation({
      mutationFn: (name: string) => api.closeSession(agentId, name),
      meta: { error: "Couldn't close the tab" },
      onSettled: refresh,
    }),
    rename: useMutation({
      mutationFn: ({ name, label }: { name: string; label: string }) =>
        api.labelSession(agentId, name, label),
      meta: { error: "Couldn't rename the tab" },
      onSettled: refresh,
    }),
    refresh,
  };
}

export function useSnapshots(agentId: string) {
  return useQuery({
    queryKey: queryKeys.snapshots(agentId),
    queryFn: () => api.snapshots(agentId),
    retry: retryUnlessClientError,
  });
}

export function useEvents(agentId: string) {
  return useQuery({
    queryKey: queryKeys.events(agentId),
    queryFn: () => api.events(agentId),
    retry: retryUnlessClientError,
  });
}

/** Snapshot now / Restore / Reset; each refreshes snapshots, activity and the cards. */
export function useSnapshotActions(agentId: string) {
  const queryClient = useQueryClient();
  const onSettled = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.snapshots(agentId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.events(agentId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.agents }),
    ]);
  return {
    snapshotNow: useMutation({
      mutationFn: () => api.snapshotNow(agentId),
      meta: { success: "Snapshot saved", silent: true },
      onSettled,
    }),
    restore: useMutation({
      mutationFn: (snapshotId: string) => api.restore(agentId, snapshotId),
      meta: { success: "The next start restores that snapshot", silent: true },
      onSettled,
    }),
    reset: useMutation({
      mutationFn: () => api.reset(agentId),
      meta: { success: "The next start is a clean sandbox", silent: true },
      onSettled,
    }),
  };
}

export function useConfig() {
  return useQuery({
    queryKey: queryKeys.config,
    queryFn: api.config,
    retry: retryUnlessClientError,
  });
}

export function usePutConfig() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (config: OwnerConfig) => api.putConfig(config),
    meta: { success: "Owner settings saved", silent: true },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.config }),
        queryClient.invalidateQueries({ queryKey: queryKeys.agents }),
      ]),
  });
}

export function useSandboxSettings(agentId: string) {
  return useQuery({
    queryKey: queryKeys.settings(agentId),
    queryFn: () => api.settings(agentId),
    retry: retryUnlessClientError,
  });
}

/** Saves optimistically, so toggles feel instant; rolls back on error. */
export function usePutSandboxSettings(agentId: string) {
  const queryClient = useQueryClient();
  const key = queryKeys.settings(agentId);
  return useMutation({
    mutationFn: (settings: SandboxSettings) =>
      api.putSettings(agentId, settings),
    meta: { error: "Couldn't save the setting; it was put back" },
    onMutate: async (settings) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<SandboxSettings>(key);
      queryClient.setQueryData(key, settings);
      return { previous };
    },
    onError: (_error, _settings, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}

export function useMcp() {
  return useQuery({
    queryKey: queryKeys.mcp,
    queryFn: api.mcp,
    retry: retryUnlessClientError,
  });
}

export function useMcpActions() {
  const queryClient = useQueryClient();
  const onSettled = () =>
    queryClient.invalidateQueries({ queryKey: queryKeys.mcp });
  return {
    /** Adds the server, then saves this user's header values in the same step. */
    add: useMutation({
      mutationFn: async ({
        server,
        values,
      }: {
        server: Omit<McpServer, "id"> & {
          oauthClient?: { clientId: string; clientSecret?: string };
        };
        values: Record<string, string>;
      }) => {
        const created = await api.addMcp(server);
        if (server.auth === "headers" && Object.keys(values).length > 0) {
          await api.setMcpCredentials(created.id, values);
        }
        return created;
      },
      meta: { success: "Server added", silent: true },
      onSettled,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api.removeMcp(id),
      meta: { success: "Server removed", error: "Couldn't remove the server" },
      onSettled,
    }),
    setCredentials: useMutation({
      mutationFn: ({
        id,
        values,
      }: {
        id: string;
        values: Record<string, string>;
      }) => api.setMcpCredentials(id, values),
      meta: { success: "Credentials saved", silent: true },
      onSettled,
    }),
    clearCredentials: useMutation({
      mutationFn: (id: string) => api.clearMcpCredentials(id),
      meta: { success: "Disconnected", error: "Couldn't disconnect" },
      onSettled,
    }),
  };
}

export function useBackups(agentId: string) {
  return useQuery({
    queryKey: queryKeys.backups(agentId),
    queryFn: () => api.backups(agentId),
    retry: retryUnlessClientError,
  });
}

export function useBackupActions(agentId: string) {
  const queryClient = useQueryClient();
  const onSettled = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.backups(agentId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.events(agentId) }),
    ]);
  return {
    backup: useMutation({
      mutationFn: () => api.backupNow(agentId),
      meta: { silent: true },
      onSettled,
    }),
    restore: useMutation({
      mutationFn: (key: string) => api.restoreBackup(agentId, key),
      meta: { silent: true },
      onSettled,
    }),
    remove: useMutation({
      mutationFn: (key: string) => api.deleteBackup(agentId, key),
      meta: { success: "Backup deleted", silent: true },
      onSettled,
    }),
  };
}

export function useAdminBackups(enabled: boolean) {
  const queryClient = useQueryClient();
  return {
    list: useQuery({
      queryKey: queryKeys.adminBackups,
      queryFn: api.adminBackups,
      enabled,
      retry: retryUnlessClientError,
    }),
    remove: useMutation({
      mutationFn: (key: string) => api.adminDeleteBackup(key),
      meta: { success: "Backup deleted", silent: true },
      onSettled: () =>
        queryClient.invalidateQueries({ queryKey: queryKeys.adminBackups }),
    }),
  };
}

/** Restarts the agent's sessions so "on restart" settings take effect. */
export function useRestartAgent(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.restartAgent(agentId),
    meta: {
      success: "Agent restarted with the current settings",
      error: "Couldn't restart the agent",
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.sessions(agentId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.events(agentId) }),
      ]),
  });
}
