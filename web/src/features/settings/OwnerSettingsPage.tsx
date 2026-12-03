import {
  IDLE_MINUTES,
  INSTANCE_TYPES,
  normalizeHost,
  type ConfigResponse,
  type NetworkMode,
  type OwnerConfig,
} from "@shared/settings";
import { LoaderCircleIcon, LockKeyholeIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { StatusScreen } from "@/app/StatusScreen";
import { AgentLogo } from "@/features/agents/AgentLogo";
import { INSTANCE_HINTS } from "@/features/sandbox/SandboxSettingsSection";
import { useAgents, useConfig, useMe, usePutConfig } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/select";
import {
  HostChips,
  Segmented,
  SettingsRow,
  SettingsSection,
  Toggle,
} from "@/ui/settings-controls";
import { Skeleton } from "@/ui/skeleton";
import { AdminBackupsCard } from "./AdminBackupsCard";

const NETWORK_OPTIONS: { value: NetworkMode; label: string; hint: string }[] = [
  {
    value: "locked",
    label: "Locked",
    hint: "New sandboxes reach only their AI gateway.",
  },
  {
    value: "allowlist",
    label: "Allowlist",
    hint: "New sandboxes reach the gateway plus these hosts.",
  },
  { value: "open", label: "Open", hint: "New sandboxes reach any HTTPS host." },
];

const SECTIONS = [
  { id: "models", label: "Models" },
  { id: "defaults", label: "Sandbox defaults" },
  { id: "limits", label: "Limits" },
  { id: "mcp", label: "MCP servers" },
  { id: "backups", label: "Backups" },
] as const;

/**
 * Jumps within the app's own scroll pane (never the document) and highlights
 * the section in view.
 */
function SectionNav() {
  const [active, setActive] = useState<string>(SECTIONS[0].id);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const first = entries
          .filter((e) => e.isIntersecting)
          .toSorted(
            (a, b) => a.boundingClientRect.top - b.boundingClientRect.top,
          )[0];
        if (first) setActive(first.target.id);
      },
      { rootMargin: "0px 0px -65% 0px" },
    );
    for (const s of SECTIONS) {
      const el = document.getElementById(s.id);
      if (el) observer.observe(el);
    }
    return () => {
      observer.disconnect();
    };
  }, []);

  const go = (id: string) => {
    const el = document.getElementById(id);
    const pane = el?.closest<HTMLElement>("[data-scroll-root]");
    if (!el || !pane) return;
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    pane.scrollTo({
      top:
        el.getBoundingClientRect().top -
        pane.getBoundingClientRect().top +
        pane.scrollTop -
        24,
      behavior: reduce ? "auto" : "smooth",
    });
    setActive(id);
  };

  return (
    <nav aria-label="Owner settings sections" className="hidden lg:block">
      <ul className="sticky top-6 space-y-1 text-sm">
        {SECTIONS.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              aria-current={active === s.id ? "true" : undefined}
              onClick={() => {
                go(s.id);
              }}
              className={cn(
                "block w-full rounded-md px-3 py-1.5 text-left transition-colors",
                active === s.id
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
              )}
            >
              {s.label}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Owner-only: editable without a redeploy; everyone else sees why they can't. */
export function OwnerSettingsPage() {
  const me = useMe();
  const config = useConfig();
  if (me.data && !me.data.isOwner) {
    return (
      <StatusScreen icon={<LockKeyholeIcon />} title="Owner settings">
        Only owners can change these settings. Your own sandbox settings are
        under each sandbox's Settings tab.
      </StatusScreen>
    );
  }
  if (config.isError) {
    return (
      <StatusScreen icon={<LockKeyholeIcon />} title="Couldn't load settings">
        {config.error.message}
      </StatusScreen>
    );
  }
  if (!config.data) return <Skeleton className="m-6 h-96" />;
  return (
    <OwnerSettingsForm
      // Remount with fresh values after a save or a reload from elsewhere.
      key={JSON.stringify(config.data.config)}
      initial={config.data.config}
      catalog={config.data.catalog}
    />
  );
}

function OwnerSettingsForm({
  initial,
  catalog,
}: {
  initial: OwnerConfig;
  catalog: ConfigResponse["catalog"];
}) {
  const [draft, setDraft] = useState(initial);
  const save = usePutConfig();
  const agents = useAgents();
  const accent = (id: string) =>
    agents.data?.agents.find((a) => a.id === id)?.accentColor ?? "currentColor";
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const set = (patch: Partial<OwnerConfig>) => {
    setDraft((d) => ({ ...d, ...patch }));
  };
  const setDefaults = (patch: Partial<OwnerConfig["defaults"]>) => {
    setDraft((d) => ({ ...d, defaults: { ...d.defaults, ...patch } }));
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pt-6 pb-28 sm:px-6">
      <header className="mb-8 space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Owner settings</h1>
        <p className="text-sm text-muted-foreground">
          Apply to everyone and take effect without a redeploy. Users can still
          change their own sandbox settings within these limits.
        </p>
      </header>

      <div className="grid gap-8 lg:grid-cols-[12rem_minmax(0,1fr)]">
        <SectionNav />

        <div className="min-w-0 space-y-8">
          <SettingsSection
            id="models"
            title="Models"
            description="Which models each agent offers, and the one it starts with. Running sessions keep their model."
          >
            {catalog.map((agent) => {
              const policy = draft.models[agent.id] ?? {
                enabled: agent.models.map((m) => m.id),
                default: agent.models[0]?.id ?? "",
              };
              const setPolicy = (next: typeof policy) => {
                set({ models: { ...draft.models, [agent.id]: next } });
              };
              return (
                <div key={agent.id} className="py-5">
                  <div className="mb-3 flex items-center gap-2.5">
                    <AgentLogo
                      agentId={agent.id}
                      name={agent.displayName}
                      accentColor={accent(agent.id)}
                      className="size-5"
                    />
                    <h3 className="text-sm font-medium">{agent.displayName}</h3>
                    <span className="text-xs text-muted-foreground">
                      {policy.enabled.length} of {agent.models.length} offered
                    </span>
                  </div>
                  <ul className="divide-y rounded-lg border">
                    {agent.models.map((m) => {
                      const on = policy.enabled.includes(m.id);
                      const isDefault = policy.default === m.id;
                      return (
                        <li
                          key={m.id}
                          className="flex items-center gap-4 px-4 py-2.5"
                        >
                          <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-sm">
                            <input
                              type="checkbox"
                              checked={on}
                              disabled={on && policy.enabled.length === 1}
                              onChange={(e) => {
                                const enabled = e.target.checked
                                  ? [...policy.enabled, m.id]
                                  : policy.enabled.filter((id) => id !== m.id);
                                setPolicy({
                                  enabled,
                                  default: enabled.includes(policy.default)
                                    ? policy.default
                                    : (enabled[0] ?? ""),
                                });
                              }}
                              className="size-4 accent-foreground"
                            />
                            <span
                              className={cn(
                                "truncate",
                                !on && "text-muted-foreground",
                              )}
                            >
                              {m.label}
                            </span>
                            <code className="hidden truncate font-mono text-xs text-muted-foreground md:inline">
                              {m.id}
                            </code>
                          </label>
                          <button
                            type="button"
                            disabled={!on || isDefault}
                            onClick={() => {
                              setPolicy({ ...policy, default: m.id });
                            }}
                            className={cn(
                              "shrink-0 rounded-full px-2.5 py-0.5 text-xs transition-colors",
                              isDefault
                                ? "bg-foreground text-background"
                                : "text-muted-foreground hover:bg-accent disabled:opacity-0",
                            )}
                          >
                            {isDefault ? "Default" : "Make default"}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </SettingsSection>

          <SettingsSection
            id="defaults"
            title="Sandbox defaults"
            description="What a new sandbox starts with until its user changes its own settings."
          >
            <SettingsRow
              label="Network"
              hint="Model traffic always goes through the agent's AI gateway."
            >
              <div className="space-y-3">
                <Segmented
                  label="Default network mode"
                  value={draft.defaults.network.mode}
                  options={NETWORK_OPTIONS}
                  onChange={(mode) => {
                    setDefaults({
                      network: { ...draft.defaults.network, mode },
                    });
                  }}
                />
                <HostChips
                  hosts={draft.defaults.network.allowlist}
                  disabled={draft.defaults.network.mode !== "allowlist"}
                  validate={normalizeHost}
                  onChange={(allowlist) => {
                    setDefaults({
                      network: { ...draft.defaults.network, allowlist },
                    });
                  }}
                />
              </div>
            </SettingsRow>
            <div className="py-5">
              <Toggle
                label="Auto-approve"
                hint="Agents run commands without asking. The sandbox is the boundary."
                checked={draft.defaults.autoApprove}
                onChange={(autoApprove) => {
                  setDefaults({ autoApprove });
                }}
              />
            </div>
            <div className="py-5">
              <Toggle
                label="Back up to R2 when a sandbox sleeps"
                hint="Off by default; users can turn it on per sandbox."
                checked={draft.defaults.autoBackup}
                onChange={(autoBackup) => {
                  setDefaults({ autoBackup });
                }}
              />
            </div>
            <SettingsRow
              label="Sleep after idle"
              hint="A snapshot is saved before a sandbox sleeps."
            >
              <Select
                value={String(draft.defaults.idleMinutes)}
                onValueChange={(v) => {
                  setDefaults({ idleMinutes: Number(v) });
                }}
              >
                <SelectTrigger
                  aria-label="Default sleep after idle"
                  className="w-full sm:w-64"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {IDLE_MINUTES.filter(
                    (m) => m <= draft.limits.maxIdleMinutes,
                  ).map((m) => (
                    <SelectItem key={m} value={String(m)}>
                      {m} minutes
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingsRow>
            <SettingsRow
              label="Instance size"
              hint="Larger sizes cost more while running."
            >
              <Select
                value={draft.defaults.instance}
                onValueChange={(v) => {
                  const instance = draft.limits.instances.find((i) => i === v);
                  if (instance) setDefaults({ instance });
                }}
              >
                <SelectTrigger
                  aria-label="Default instance size"
                  className="w-full sm:w-80"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {draft.limits.instances.map((i) => (
                    <SelectItem key={i} value={i}>
                      {i} · {INSTANCE_HINTS[i]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingsRow>
          </SettingsSection>

          <SettingsSection
            id="limits"
            title="Limits"
            description="The most users can choose for their own sandboxes. Spend limits per user live in AI Gateway."
          >
            <SettingsRow
              label="Longest sleep-after-idle"
              hint="Caps how long an idle sandbox keeps running."
            >
              <Select
                value={String(draft.limits.maxIdleMinutes)}
                onValueChange={(v) => {
                  const maxIdleMinutes = Number(v);
                  setDraft((d) => ({
                    ...d,
                    limits: { ...d.limits, maxIdleMinutes },
                    defaults: {
                      ...d.defaults,
                      idleMinutes: Math.min(
                        d.defaults.idleMinutes,
                        maxIdleMinutes,
                      ),
                    },
                  }));
                }}
              >
                <SelectTrigger
                  aria-label="Longest sleep-after-idle"
                  className="w-full sm:w-64"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {IDLE_MINUTES.map((m) => (
                    <SelectItem key={m} value={String(m)}>
                      {m} minutes
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingsRow>
            <SettingsRow
              label="Instance sizes"
              hint="Users pick from these. The default must be one of them."
            >
              <div className="grid gap-2 sm:grid-cols-2">
                {INSTANCE_TYPES.map((i) => {
                  const on = draft.limits.instances.includes(i);
                  return (
                    <label
                      key={i}
                      aria-label={`${i} (${INSTANCE_HINTS[i] ?? ""})`}
                      className={cn(
                        "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors",
                        on
                          ? "border-foreground/30 bg-accent/40"
                          : "hover:bg-accent/30",
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={on && draft.limits.instances.length === 1}
                        onChange={(e) => {
                          const instances = e.target.checked
                            ? [...draft.limits.instances, i]
                            : draft.limits.instances.filter((x) => x !== i);
                          setDraft((d) => ({
                            ...d,
                            limits: { ...d.limits, instances },
                            defaults: instances.includes(d.defaults.instance)
                              ? d.defaults
                              : {
                                  ...d.defaults,
                                  instance: instances[0] ?? d.defaults.instance,
                                },
                          }));
                        }}
                        className="mt-0.5 size-4 accent-foreground"
                      />
                      <span>
                        <span className="block font-medium">{i}</span>
                        <span className="block text-xs text-muted-foreground">
                          {INSTANCE_HINTS[i]}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </SettingsRow>
          </SettingsSection>

          <SettingsSection
            id="mcp"
            title="MCP servers"
            description="Owners can always publish servers for everyone from Connections."
          >
            <div className="py-5">
              <Toggle
                label="Let users add their own MCP servers"
                hint="When off, users can only connect to servers you publish."
                checked={draft.mcp.allowUserServers}
                onChange={(allowUserServers) => {
                  set({ mcp: { allowUserServers } });
                }}
              />
            </div>
          </SettingsSection>

          <AdminBackupsCard />
        </div>
      </div>

      {(dirty || save.isPending || save.isError) && (
        <div className="fixed inset-x-0 bottom-4 z-20 flex justify-center px-4">
          <div className="flex w-full max-w-2xl items-center gap-3 rounded-xl border bg-popover px-4 py-3 shadow-lg">
            <p
              className={cn(
                "min-w-0 flex-1 truncate text-sm",
                save.isError ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {save.isError
                ? `Couldn't save: ${save.error.message}`
                : "You have unsaved changes."}
            </p>
            <Button
              variant="ghost"
              disabled={save.isPending}
              onClick={() => {
                setDraft(initial);
                save.reset();
              }}
            >
              Discard
            </Button>
            <Button
              disabled={!dirty || save.isPending}
              onClick={() => {
                save.mutate(draft);
              }}
            >
              {save.isPending && <LoaderCircleIcon className="animate-spin" />}
              Save changes
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
