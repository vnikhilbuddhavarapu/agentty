import {
  IDLE_MINUTES,
  normalizeHost,
  type NetworkMode,
  type SandboxSettings,
} from "@shared/settings";
import { CheckIcon, LoaderCircleIcon, TriangleAlertIcon } from "lucide-react";
import {
  useConfig,
  usePutSandboxSettings,
  useMcp,
  useSandboxSettings,
} from "@/lib/queries";
import {
  HostChips,
  Segmented,
  SettingsRow,
  SettingsSection,
  Toggle,
} from "@/ui/settings-controls";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/select";
import { Skeleton } from "@/ui/skeleton";
import { useSandboxAgent } from "./SandboxLayout";

const NETWORK_OPTIONS: { value: NetworkMode; label: string; hint: string }[] = [
  {
    value: "locked",
    label: "Locked",
    hint: "Only the agent's AI gateway. Nothing else can be reached.",
  },
  {
    value: "allowlist",
    label: "Allowlist",
    hint: "The AI gateway plus the hosts listed below.",
  },
  {
    value: "open",
    label: "Open",
    hint: "Any HTTPS host. Credentials are still never exposed to the sandbox.",
  },
];

/** From the Containers limits page (vCPU · memory · disk). */
export const INSTANCE_HINTS: Record<string, string> = {
  lite: "1/16 vCPU · 256 MiB · 2 GB disk",
  basic: "1/4 vCPU · 1 GiB · 4 GB disk",
  "standard-1": "1/2 vCPU · 4 GiB · 8 GB disk",
  "standard-2": "1 vCPU · 6 GiB · 12 GB disk",
  "standard-3": "2 vCPU · 8 GiB · 16 GB disk",
  "standard-4": "4 vCPU · 12 GiB · 20 GB disk",
};

function Applies({ when }: { when: string }) {
  return (
    <span className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground">
      Applies {when}
    </span>
  );
}

export function SandboxSettingsSection() {
  const agent = useSandboxAgent();
  const settings = useSandboxSettings(agent.id);
  const config = useConfig();
  const save = usePutSandboxSettings(agent.id);
  const mcp = useMcp();

  if (settings.isPending || config.isPending) {
    return <Skeleton className="m-6 h-96" />;
  }
  if (!settings.data || !config.data) {
    const reason = settings.error?.message ?? config.error?.message;
    return (
      <p className="m-6 flex items-center gap-2 text-sm text-destructive">
        <TriangleAlertIcon className="size-4" /> Couldn't load settings
        {reason ? `: ${reason}` : "."}
      </p>
    );
  }
  const current = settings.data;
  const { limits } = config.data.config;
  const update = (patch: Partial<SandboxSettings>) => {
    save.mutate({ ...current, ...patch });
  };
  const ready = mcp.data?.servers.filter((sv) => sv.ready) ?? [];

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold tracking-tight">
            Sandbox settings
          </h2>
          <p className="text-sm text-muted-foreground">
            For your {agent.displayName} sandbox only. Changes save
            automatically.
          </p>
        </div>
        <span
          className="flex items-center gap-1.5 text-xs text-muted-foreground"
          aria-live="polite"
        >
          {save.isPending ? (
            <>
              <LoaderCircleIcon className="size-3.5 animate-spin" /> Saving…
            </>
          ) : save.isSuccess ? (
            <>
              <CheckIcon className="size-3.5" /> Saved
            </>
          ) : null}
        </span>
      </header>

      <SettingsSection
        id="network"
        title="Network"
        description="Which hosts the sandbox can reach. Model traffic always goes through your AI gateway, and MCP servers you connect are always reachable."
        aside={<Applies when="live" />}
      >
        <SettingsRow label="Mode">
          <Segmented
            label="Network mode"
            value={current.network.mode}
            options={NETWORK_OPTIONS}
            onChange={(mode) => {
              update({ network: { ...current.network, mode } });
            }}
          />
        </SettingsRow>
        <SettingsRow
          label="Allowlist"
          hint="Exact hosts or *.example.com. Used in Allowlist mode."
        >
          <HostChips
            hosts={current.network.allowlist}
            disabled={current.network.mode !== "allowlist"}
            validate={normalizeHost}
            onChange={(allowlist) => {
              update({ network: { ...current.network, allowlist } });
            }}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        id="agent"
        title="Agent"
        description="How the agent runs inside the sandbox."
        aside={<Applies when="on restart" />}
      >
        <div className="py-5">
          <Toggle
            label="Auto-approve"
            hint="The agent runs commands and edits files without asking (e.g. Claude's “bypass permissions”). The sandbox is isolated and holds no secrets; snapshots and backups let you undo."
            checked={current.autoApprove}
            onChange={(autoApprove) => {
              update({ autoApprove });
            }}
          />
        </div>
      </SettingsSection>

      <SettingsSection
        id="lifecycle"
        title="Lifecycle"
        description="When the sandbox sleeps and how big it is. Sandboxes are billed while running."
      >
        <SettingsRow
          label="Sleep after idle"
          hint="A snapshot is saved first. Applies from the next idle period."
        >
          <Select
            value={String(current.idleMinutes)}
            onValueChange={(v) => {
              update({ idleMinutes: Number(v) });
            }}
          >
            <SelectTrigger
              aria-label="Sleep after idle"
              className="w-full sm:w-64"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {IDLE_MINUTES.filter((m) => m <= limits.maxIdleMinutes).map(
                (m) => (
                  <SelectItem key={m} value={String(m)}>
                    {m} minutes
                  </SelectItem>
                ),
              )}
            </SelectContent>
          </Select>
        </SettingsRow>
        <SettingsRow
          label="Instance size"
          hint="Larger sizes cost more. Applies the next time the sandbox starts."
        >
          <Select
            value={current.instance}
            onValueChange={(v) => {
              const instance = limits.instances.find((i) => i === v);
              if (instance) update({ instance });
            }}
          >
            <SelectTrigger
              aria-label="Instance size"
              className="w-full sm:w-80"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {limits.instances.map((i) => (
                <SelectItem key={i} value={i}>
                  {i} · {INSTANCE_HINTS[i]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        id="backups"
        title="Backups"
        description="Copies of /workspace and the agent's conversations in R2, kept 90 days. Unlike snapshots they survive agent upgrades."
        aside={<Applies when="next idle period" />}
      >
        <div className="py-5">
          <Toggle
            label="Back up to R2 when the sandbox sleeps"
            hint="Adds a few seconds to each sleep. You can always back up manually from the Snapshots tab."
            checked={current.autoBackup}
            onChange={(autoBackup) => {
              update({ autoBackup });
            }}
          />
        </div>
      </SettingsSection>

      <SettingsSection
        id="mcp"
        title="MCP servers"
        description="Ready servers from Connections that this sandbox's agent can use."
        aside={<Applies when="on restart" />}
      >
        {mcp.isError ? (
          <p className="py-5 text-sm text-destructive">
            Couldn't load MCP servers: {mcp.error.message}
          </p>
        ) : ready.length === 0 ? (
          <p className="py-5 text-sm text-muted-foreground">
            No ready servers. Add one under Connections.
          </p>
        ) : (
          ready.map((sv) => (
            <div key={sv.id} className="py-4">
              <Toggle
                label={sv.name}
                hint={sv.url}
                checked={!current.mcpDisabled.includes(sv.id)}
                onChange={(on) => {
                  const disabled = current.mcpDisabled.filter(
                    (id) => id !== sv.id,
                  );
                  update({ mcpDisabled: on ? disabled : [...disabled, sv.id] });
                }}
              />
            </div>
          ))
        )}
      </SettingsSection>
    </div>
  );
}
