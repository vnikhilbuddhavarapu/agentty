import { Command } from "cmdk";
import {
  LayoutGridIcon,
  MoonIcon,
  PanelLeftIcon,
  PanelRightIcon,
  PlugZapIcon,
  SettingsIcon,
  SquareIcon,
  SquareTerminalIcon,
  SunIcon,
} from "lucide-react";
import { Dialog } from "radix-ui";
import type { ReactNode } from "react";
import { useMatch, useNavigate } from "react-router";
import { AgentLogo } from "@/features/agents/AgentLogo";
import { useAgents, useStopSandboxes } from "@/lib/queries";
import { useShell } from "./shell";
import { useTheme } from "./theme";

const ITEM =
  "flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm aria-selected:bg-accent [&_svg]:size-4 [&_svg]:text-muted-foreground";
const GROUP =
  "[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-muted-foreground";

/** A tab name unlikely to clash with existing ones ([a-z0-9-] only). */
function freshShellName(): string {
  return `shell-${Date.now().toString(36)}`;
}

interface PaletteCommand {
  value: string;
  icon: ReactNode;
  label: string;
  onSelect: () => void;
}

function PaletteGroup({
  heading,
  commands,
}: {
  heading: string;
  commands: PaletteCommand[];
}) {
  return (
    <Command.Group heading={heading} className={GROUP}>
      {commands.map((c) => (
        <Command.Item
          key={c.value}
          value={c.value}
          className={ITEM}
          onSelect={c.onSelect}
        >
          {c.icon}
          {c.label}
        </Command.Item>
      ))}
    </Command.Group>
  );
}

export function CommandPalette() {
  const { paletteOpen, setPaletteOpen, toggleSidebar, toggleDetails } =
    useShell();
  const { theme, toggleTheme } = useTheme();
  const agents = useAgents();
  const stop = useStopSandboxes();
  const navigate = useNavigate();
  const sandbox = useMatch("/agents/:agentId/*")?.params.agentId;

  const run = (action: () => void) => () => {
    setPaletteOpen(false);
    action();
  };
  const go = (to: string) => run(() => void navigate(to));
  const list = agents.data?.agents ?? [];

  const sandboxCommands: PaletteCommand[] = [
    ...list.map((a) => ({
      value: `open ${a.displayName}`,
      icon: (
        <AgentLogo
          agentId={a.id}
          name={a.displayName}
          accentColor={a.accentColor}
          className="size-4"
        />
      ),
      label: `Open ${a.displayName}`,
      onSelect: go(`/agents/${a.id}`),
    })),
    ...(sandbox
      ? [
          {
            value: "new shell tab",
            icon: <SquareTerminalIcon />,
            label: "New shell tab",
            onSelect: run(() => {
              void navigate(
                `/agents/${sandbox}?tab=${freshShellName()}&kind=shell`,
              );
            }),
          },
        ]
      : []),
    ...list
      .filter((a) => a.status === "active" || a.status === "idle")
      .map((a) => ({
        value: `stop ${a.displayName}`,
        icon: <SquareIcon />,
        label: `Stop ${a.displayName} sandbox`,
        onSelect: run(() => {
          stop.mutate(a.id);
        }),
      })),
  ];
  const goCommands: PaletteCommand[] = [
    {
      value: "overview",
      icon: <LayoutGridIcon />,
      label: "Overview",
      onSelect: go("/"),
    },
    {
      value: "connections",
      icon: <PlugZapIcon />,
      label: "Connections",
      onSelect: go("/connections"),
    },
    {
      value: "settings",
      icon: <SettingsIcon />,
      label: "Settings",
      onSelect: go("/settings"),
    },
  ];
  const viewCommands: PaletteCommand[] = [
    {
      value: "toggle sidebar",
      icon: <PanelLeftIcon />,
      label: "Toggle sidebar",
      onSelect: run(toggleSidebar),
    },
    {
      value: "toggle details panel",
      icon: <PanelRightIcon />,
      label: "Toggle details panel",
      onSelect: run(toggleDetails),
    },
    {
      value: "toggle theme",
      icon: theme === "dark" ? <SunIcon /> : <MoonIcon />,
      label:
        theme === "dark" ? "Switch to light theme" : "Switch to dark theme",
      onSelect: run(toggleTheme),
    },
  ];

  return (
    <Dialog.Root open={paletteOpen} onOpenChange={setPaletteOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-[15%] left-1/2 z-50 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          <Dialog.Title className="sr-only">Commands</Dialog.Title>
          <Command loop>
            <Command.Input
              placeholder="Type a command or search…"
              className="h-12 w-full border-b bg-transparent px-4 text-sm outline-none placeholder:text-muted-foreground"
            />
            <Command.List className="max-h-80 overflow-y-auto p-1.5">
              <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">
                No matching commands.
              </Command.Empty>
              <PaletteGroup heading="Sandboxes" commands={sandboxCommands} />
              <PaletteGroup heading="Go to" commands={goCommands} />
              <PaletteGroup heading="View" commands={viewCommands} />
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
