import type { AgentSummary } from "@shared/api";
import { RotateCwIcon, SquareIcon, TriangleAlertIcon } from "lucide-react";
import {
  NavLink,
  Outlet,
  useNavigate,
  useOutletContext,
  useParams,
} from "react-router";
import { StatusScreen } from "@/app/StatusScreen";
import { STOP_WARNING } from "@/features/agents/AgentCard";
import { AgentLogo } from "@/features/agents/AgentLogo";
import { StatusBadge } from "@/features/agents/StatusBadge";
import {
  useAgents,
  useRestartAgent,
  useSandboxSettings,
  useStopSandboxes,
} from "@/lib/queries";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import { Skeleton } from "@/ui/skeleton";

const SECTIONS = [
  { to: "", label: "Terminal", end: true },
  { to: "snapshots", label: "Snapshots" },
  { to: "activity", label: "Activity" },
  { to: "settings", label: "Settings" },
];

/** The sandbox page: identity, actions and section tabs around the routed section. */
export function SandboxLayout() {
  const { agentId = "" } = useParams();
  const agents = useAgents();
  const agent = agents.data?.agents.find((a) => a.id === agentId);
  const stop = useStopSandboxes();
  const restart = useRestartAgent(agentId);
  const settings = useSandboxSettings(agentId);
  const navigate = useNavigate();

  if (agents.isPending) {
    return <Skeleton className="m-4 h-12" />;
  }
  if (!agent) {
    return (
      <StatusScreen icon={<TriangleAlertIcon />} title="Unknown sandbox">
        There's no agent called "{agentId}".
      </StatusScreen>
    );
  }
  const running = agent.status === "active" || agent.status === "idle";
  const modelLabel = agent.models.find(
    (m) => m.id === agent.currentModel,
  )?.label;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 pt-3">
        <div className="flex size-9 items-center justify-center rounded-lg border bg-background">
          <AgentLogo
            agentId={agent.id}
            name={agent.displayName}
            accentColor={agent.accentColor}
            className="size-5"
          />
        </div>
        <div className="min-w-0">
          <h1 className="text-base leading-tight font-semibold">
            {agent.displayName}
          </h1>
          <p className="truncate text-xs text-muted-foreground">
            {running && modelLabel
              ? `Started with ${modelLabel}`
              : agent.description}
          </p>
        </div>
        <StatusBadge status={agent.status} />
        {settings.data?.autoApprove && (
          <span
            className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground"
            title="The agent runs commands without asking. Change it in Settings."
          >
            Auto-approve
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {running && (
            <ConfirmDialog
              trigger={
                <Button variant="ghost" size="sm" disabled={restart.isPending}>
                  <RotateCwIcon
                    className={cn(restart.isPending && "animate-spin")}
                  />
                  Restart agent
                </Button>
              }
              title={`Restart ${agent.displayName}?`}
              description="Ends the open terminals and starts the agent again with the current settings. Files stay as they are and the agent resumes its conversation."
              confirmLabel="Restart agent"
              onConfirm={() => {
                restart.mutate();
              }}
            />
          )}
          {running && (
            <ConfirmDialog
              trigger={
                <Button variant="outline" size="sm" disabled={stop.isPending}>
                  <SquareIcon />
                  Stop
                </Button>
              }
              title={`Stop the ${agent.displayName} sandbox?`}
              description={STOP_WARNING}
              confirmLabel="Stop sandbox"
              destructive
              onConfirm={() => {
                stop.mutate(agent.id, {
                  onSuccess: () => {
                    void navigate("/");
                  },
                });
              }}
            />
          )}
        </div>
        <nav aria-label="Sandbox sections" className="-mb-px flex w-full gap-1">
          {SECTIONS.map((section) => (
            <NavLink
              key={section.label}
              to={section.to}
              end={section.end ?? false}
              className={({ isActive }) =>
                cn(
                  "border-b-2 px-3 py-2 text-sm transition-colors",
                  isActive
                    ? "border-foreground font-medium text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )
              }
            >
              {section.label}
            </NavLink>
          ))}
        </nav>
      </div>
      <Outlet context={agent} />
    </div>
  );
}

/** The sandbox's agent, for section pages. */
export function useSandboxAgent(): AgentSummary {
  return useOutletContext<AgentSummary>();
}
