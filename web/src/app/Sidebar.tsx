import type { AgentStatus } from "@shared/api";
import {
  LayoutGridIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PlugZapIcon,
  SettingsIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { NavLink } from "react-router";
import { AgentLogo } from "@/features/agents/AgentLogo";
import { statusDot } from "@/features/agents/StatusBadge";
import { useAgents } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { useShell } from "./shell";

function Item({
  to,
  icon,
  label,
  collapsed,
  end,
  trailing,
}: {
  to: string;
  icon: ReactNode;
  label: string;
  collapsed: boolean;
  end?: boolean;
  trailing?: ReactNode;
}) {
  const { setDrawerOpen } = useShell();
  return (
    <NavLink
      to={to}
      end={end ?? false}
      title={collapsed ? label : undefined}
      onClick={() => {
        setDrawerOpen(false);
      }}
      className={({ isActive }) =>
        cn(
          "flex h-9 items-center gap-3 rounded-md px-2.5 text-sm transition-colors",
          isActive
            ? "bg-accent font-medium text-foreground"
            : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
          collapsed && "justify-center px-0",
        )
      }
    >
      <span className="flex size-5 shrink-0 items-center justify-center [&_svg]:size-4">
        {icon}
      </span>
      {!collapsed && <span className="min-w-0 flex-1 truncate">{label}</span>}
      {!collapsed && trailing}
    </NavLink>
  );
}

function StatusDot({ status }: { status: AgentStatus }) {
  return (
    <span
      className={cn("size-2 shrink-0 rounded-full", statusDot(status))}
      aria-hidden
    />
  );
}

function Section({
  title,
  collapsed,
  children,
}: {
  title: string;
  collapsed: boolean;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1">
      {collapsed ? (
        <div className="mx-auto my-2 h-px w-6 bg-border" />
      ) : (
        <p className="px-2.5 pt-3 pb-1 text-xs font-medium tracking-wide text-muted-foreground/70 uppercase">
          {title}
        </p>
      )}
      {children}
    </div>
  );
}

export function SidebarNav({ collapsed }: { collapsed: boolean }) {
  const agents = useAgents();
  return (
    <nav aria-label="Main" className="flex flex-1 flex-col gap-1 p-2">
      <Item
        to="/"
        end
        icon={<LayoutGridIcon />}
        label="Overview"
        collapsed={collapsed}
      />
      <Section title="Sandboxes" collapsed={collapsed}>
        {agents.data?.agents.map((agent) => (
          <Item
            key={agent.id}
            to={`/agents/${agent.id}`}
            collapsed={collapsed}
            label={agent.displayName}
            icon={
              <span className="relative">
                <AgentLogo
                  agentId={agent.id}
                  name={agent.displayName}
                  accentColor={agent.accentColor}
                  className="size-4"
                />
                {collapsed && (
                  <span className="absolute -right-1 -bottom-1">
                    <StatusDot status={agent.status} />
                  </span>
                )}
              </span>
            }
            trailing={<StatusDot status={agent.status} />}
          />
        ))}
      </Section>
      <Section title="Workspace" collapsed={collapsed}>
        <Item
          to="/connections"
          icon={<PlugZapIcon />}
          label="Connections"
          collapsed={collapsed}
        />
        <Item
          to="/settings"
          icon={<SettingsIcon />}
          label="Settings"
          collapsed={collapsed}
        />
      </Section>
    </nav>
  );
}

/** Desktop sidebar; phone widths use the drawer in AppShell. */
export function Sidebar() {
  const { sidebarCollapsed, toggleSidebar } = useShell();
  return (
    <aside
      className={cn(
        "hidden shrink-0 flex-col border-r bg-muted/30 transition-[width] duration-200 md:flex",
        sidebarCollapsed ? "w-14" : "w-60",
      )}
    >
      <SidebarNav collapsed={sidebarCollapsed} />
      <button
        type="button"
        onClick={toggleSidebar}
        className="m-2 flex h-9 items-center gap-3 rounded-md px-2.5 text-sm text-muted-foreground hover:bg-accent/60 hover:text-foreground"
        aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
      >
        {sidebarCollapsed ? (
          <PanelLeftOpenIcon className="mx-auto size-4" />
        ) : (
          <>
            <PanelLeftCloseIcon className="size-4" /> Collapse
          </>
        )}
      </button>
    </aside>
  );
}
