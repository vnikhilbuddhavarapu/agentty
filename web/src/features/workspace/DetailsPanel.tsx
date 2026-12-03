import type { AgentSummary, SessionInfo } from "@shared/api";
import {
  BotIcon,
  CameraIcon,
  SquareTerminalIcon,
  TimerIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { StatusBadge } from "@/features/agents/StatusBadge";
import { timeAgo } from "@/lib/utils";

const IDLE_STOP_MINUTES = 5;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

function Block({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-1 border-b px-4 py-3 last:border-b-0">
      <h2 className="flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase [&_svg]:size-3.5">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

/** At-a-glance state of the sandbox, beside the terminal. */
export function DetailsPanel({
  agent,
  sessions,
  connected,
}: {
  agent: AgentSummary;
  sessions: SessionInfo[];
  connected: boolean;
}) {
  const model =
    agent.models.find((m) => m.id === agent.currentModel)?.label ?? "—";
  const agentTabs = sessions.filter((s) => s.kind === "agent").length;
  const shellTabs = sessions.length - agentTabs;

  return (
    <aside
      aria-label="Sandbox details"
      className="hidden w-72 shrink-0 overflow-y-auto border-l bg-background lg:block"
    >
      <Block icon={<BotIcon />} title="Sandbox">
        <dl>
          <Row label="Status">
            <StatusBadge
              status={
                connected && agent.status !== "active" ? "active" : agent.status
              }
            />
          </Row>
          <Row label="Model">{model}</Row>
          <Row label="Tabs">
            {agentTabs} agent · {shellTabs} shell
          </Row>
        </dl>
      </Block>
      <Block icon={<TimerIcon />} title="Lifecycle">
        <p className="text-sm text-muted-foreground">
          Keeps running while a terminal is open. {IDLE_STOP_MINUTES} minutes
          after the last one closes, it saves a snapshot and goes to sleep.
        </p>
      </Block>
      <Block icon={<CameraIcon />} title="Snapshots">
        <p className="text-sm text-muted-foreground">
          {agent.lastSnapshotAt === null
            ? "No snapshot yet. One is saved automatically before the sandbox sleeps or stops."
            : `Last saved ${timeAgo(agent.lastSnapshotAt)}. Saved automatically before the sandbox sleeps or stops.`}
        </p>
      </Block>
      <Block icon={<SquareTerminalIcon />} title="Shortcuts">
        <dl className="text-sm">
          <Row label="Commands">⌘K</Row>
          <Row label="Find in terminal">⌘F</Row>
          <Row label="Copy selection">Drag, then ⌘C</Row>
          <Row label="Native select">⌥ (Shift) + drag</Row>
          <Row label="New tmux window">Ctrl+B c</Row>
          <Row label="Detach">Ctrl+B d</Row>
        </dl>
      </Block>
    </aside>
  );
}
