export interface Me {
  email: string;
  uid: string;
  name: string | null;
  /** "dev" only in local development; the UI hides sign-out then. */
  authSource: "access" | "dev";
  /** May edit owner settings. */
  isOwner: boolean;
}

export interface AgentModel {
  id: string;
  label: string;
  default?: boolean;
}

/**
 * - active: container running with at least one terminal attached
 * - idle: container running, no terminal attached; it stops after the inactivity timeout
 * - stopped: container stopped after running before (files are gone until snapshots, Phase 3)
 */
export type AgentStatus =
  | "not_started"
  | "active"
  | "idle"
  /** Stopped with a saved snapshot: Launch restores files and resumes the agent. */
  | "sleeping"
  | "stopped"
  | "error";

export interface SandboxStatus {
  running: boolean;
  terminals: number;
  /** Epoch ms of the last container start by this sandbox, if any. */
  lastStartedAt: number | null;
  /** Model of the agent session, i.e. the user's last choice. */
  model: string | null;
  /** Epoch ms of the newest snapshot, if any. */
  lastSnapshotAt: number | null;
}

/** A saved container filesystem (Containers snapshot handle plus our metadata). */
export interface SnapshotRecord {
  id: string;
  size: number;
  createdAt: number;
  reason: "auto" | "manual";
  /** The image it was taken from; snapshots only restore onto the same image. */
  image: string;
}

export interface AgentSummary {
  id: string;
  displayName: string;
  description: string;
  accentColor: string;
  models: AgentModel[];
  defaultModel: string;
  /** Model of the running (or last) session; the card preselects it. */
  currentModel: string | null;
  status: AgentStatus;
  lastSnapshotAt: number | null;
}

export interface AgentsResponse {
  agents: AgentSummary[];
}

export interface ErrorBody {
  error: { code: string; message: string };
}

export type SessionKind = "agent" | "shell";

/** One tmux session in a sandbox: a terminal tab. */
export interface SessionInfo {
  name: string;
  kind: SessionKind;
  label: string;
  /** Browser terminals attached right now. */
  attached: number;
}

export interface SessionsResponse {
  sessions: SessionInfo[];
}

/** Tab labels are free text, kept short. */
export const MAX_LABEL_LENGTH = 40;

export interface SnapshotsResponse {
  snapshots: (SnapshotRecord & {
    /** Same image and not expired: Restore is possible. */
    restorable: boolean;
  })[];
  /** Set by Restore or Reset; applies to the next start. */
  next: { mode: "clean" } | { mode: "snapshot"; id: string } | null;
  running: boolean;
}

export type SandboxEventType =
  | "started"
  | "restored"
  | "restore_failed"
  | "slept"
  | "stopped"
  | "snapshot"
  | "snapshot_failed"
  | "restore_requested"
  | "reset"
  | "tool_call"
  | "backup"
  | "backup_restored"
  | "backup_failed"
  | "agent_restarted";

export interface SandboxEvent {
  at: number;
  type: SandboxEventType;
  detail?: string;
}

export interface EventsResponse {
  events: SandboxEvent[];
}
