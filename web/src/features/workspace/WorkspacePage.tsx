import type { SessionInfo, SessionKind } from "@shared/api";
import { SESSION_NAME } from "@shared/protocol";
import {
  LoaderCircleIcon,
  PanelRightIcon,
  RotateCwIcon,
  SquareTerminalIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { useShell } from "@/app/shell";
import { useTheme } from "@/app/theme";
import { LaunchScreen } from "@/features/launch/LaunchScreen";
import {
  TERMINAL_BACKGROUND,
  type TerminalHandle,
} from "@/features/terminal/create-terminal";
import { SearchBar } from "@/features/terminal/SearchBar";
import { KeyBar } from "@/features/terminal/KeyBar";
import { TerminalView } from "@/features/terminal/TerminalView";
import { useTerminalConnection } from "@/features/terminal/useTerminalConnection";
import { useAgents, useSessionActions, useSessions } from "@/lib/queries";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";
import { DetailsPanel } from "./DetailsPanel";
import { SessionTabs } from "./SessionTabs";

const MAIN = "main";

/** A free `agent-N` / `shell-N` name (tmux session names allow [a-z0-9-]). */
function nextName(kind: SessionKind, taken: SessionInfo[]): string {
  const names = new Set(taken.map((s) => s.name));
  for (let n = 1; ; n += 1) {
    const name = `${kind}-${n}`;
    if (!names.has(name)) return name;
  }
}

export function WorkspacePage() {
  const { agentId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  // An invalid name (e.g. a stale link) would be rejected by the server; use main.
  const requested = params.get("tab");
  const tab =
    requested !== null && SESSION_NAME.test(requested) ? requested : MAIN;
  const kind: SessionKind = params.get("kind") === "shell" ? "shell" : "agent";
  const model = params.get("model");

  const agents = useAgents();
  const agent = agents.data?.agents.find((a) => a.id === agentId);
  const { theme } = useTheme();
  const { detailsOpen, toggleDetails } = useShell();

  const [handle, setHandle] = useState<TerminalHandle | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const target = useMemo(
    () => ({
      agentId,
      session: tab,
      kind,
      model: kind === "agent" ? model : null,
    }),
    [agentId, tab, kind, model],
  );
  // Once any tab here was live (or the card says it's running), the sandbox is
  // warm: switching tabs shows a small indicator, not the launch checklist.
  const [wasLive, setWasLive] = useState(false);
  const warm =
    wasLive || agent?.status === "active" || agent?.status === "idle";
  const { state, retry } = useTerminalConnection(target, handle, warm);
  const ready = state.phase === "ready";
  if (ready && !wasLive) setWasLive(true);

  const sessions = useSessions(agentId, ready);
  const actions = useSessionActions(agentId);
  const { refresh } = actions;

  useEffect(() => {
    if (ready) {
      handle?.term.focus();
      void refresh();
    }
  }, [ready, handle, refresh]);

  // Server tabs, plus the active one while it is still being created.
  const tabs = useMemo(() => {
    const list = sessions.data?.sessions ?? [];
    return list.some((s) => s.name === tab)
      ? list
      : [
          ...list,
          {
            name: tab,
            kind,
            label: kind === "agent" ? (agent?.displayName ?? "Agent") : "Shell",
            attached: 0,
          },
        ];
  }, [sessions.data, tab, kind, agent]);
  const activeKind = tabs.find((s) => s.name === tab)?.kind ?? kind;

  // The URL keeps each tab's kind, so switching tabs never changes the target
  // of a live connection (which used to reconnect and steal focus).
  const select = useCallback(
    (name: string, tabKind: SessionKind) => {
      if (name === tab) return;
      setSearchOpen(false);
      setParams((p) => {
        const next = new URLSearchParams(p);
        next.set("tab", name);
        next.set("kind", tabKind);
        return next;
      });
    },
    [setParams, tab],
  );
  const openShell = () => {
    select(nextName("shell", tabs), "shell");
  };
  const fetchClipboard = useCallback(() => api.clipboard(agentId), [agentId]);
  const onSearchShortcut = useCallback(() => {
    setSearchOpen(true);
  }, []);

  const overlay =
    state.phase === "exited"
      ? "exited"
      : state.phase === "reconnecting"
        ? "reconnecting"
        : ready
          ? null
          : warm && state.phase !== "error" && state.phase !== "closed"
            ? "connecting"
            : "launch";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3 sm:px-4">
        {agent && (
          <SessionTabs
            agentName={agent.displayName}
            sessions={tabs}
            active={tab}
            onSelect={(name) => {
              select(name, tabs.find((s) => s.name === name)?.kind ?? "agent");
            }}
            onNew={(newKind) => {
              select(nextName(newKind, tabs), newKind);
            }}
            onRename={(name, label) => {
              actions.rename.mutate({ name, label });
            }}
            onClose={(name) => {
              actions.close.mutate(name, {
                onSuccess: () => {
                  if (name === tab) {
                    const other = tabs.find((s) => s.name !== name);
                    select(other?.name ?? MAIN, other?.kind ?? "agent");
                  }
                },
              });
            }}
          />
        )}
        <ConnectionDot phase={state.phase} ready={ready} />
        <Button
          variant="ghost"
          size="icon"
          className="hidden lg:inline-flex"
          aria-label={detailsOpen ? "Hide details" : "Show details"}
          aria-pressed={detailsOpen}
          onClick={toggleDetails}
        >
          <PanelRightIcon />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1">
        <div
          className="relative min-h-0 min-w-0 flex-1 p-2 sm:p-3"
          style={{ backgroundColor: TERMINAL_BACKGROUND[theme] }}
        >
          {/* Mounted from the start so its size is known before connecting. */}
          <TerminalView
            theme={theme}
            onReady={setHandle}
            onSearchShortcut={onSearchShortcut}
            fetchClipboard={fetchClipboard}
            className={cn(
              "transition-opacity duration-500",
              ready || overlay === "reconnecting" ? "opacity-100" : "opacity-0",
            )}
          />
          {searchOpen && handle && (
            <SearchBar
              handle={handle}
              onClose={() => {
                setSearchOpen(false);
              }}
            />
          )}

          {overlay === "reconnecting" && (
            <div className="absolute inset-0 flex items-center justify-center bg-background/60 backdrop-blur-[2px]">
              <div className="flex items-center gap-2 rounded-lg border bg-popover px-4 py-2 text-sm shadow-lg">
                <LoaderCircleIcon className="size-4 animate-spin" />
                Reconnecting… (attempt {state.retry})
              </div>
            </div>
          )}

          {overlay === "exited" && agent && (
            <div className="absolute inset-0 flex items-center justify-center bg-background p-6 text-foreground">
              <div className="flex flex-col items-center gap-4 text-center">
                <p className="text-sm text-muted-foreground">
                  {state.exit?.reason === "detached"
                    ? "Detached from the session. It keeps running."
                    : activeKind === "agent"
                      ? `${agent.displayName} exited${state.exit?.code === null || state.exit?.code === undefined ? "" : ` (code ${state.exit.code})`}.`
                      : "Shell closed."}
                </p>
                <div className="flex gap-2">
                  <Button onClick={retry}>
                    <RotateCwIcon />
                    {state.exit?.reason === "detached"
                      ? "Reattach"
                      : activeKind === "agent"
                        ? "Restart agent"
                        : "Restart shell"}
                  </Button>
                  {state.exit?.reason !== "detached" &&
                    activeKind === "agent" && (
                      <Button variant="outline" onClick={openShell}>
                        <SquareTerminalIcon />
                        Open shell
                      </Button>
                    )}
                </div>
              </div>
            </div>
          )}

          {overlay === "connecting" && (
            // Delayed so a fast tab switch never flashes it.
            <div className="absolute inset-0 flex animate-in items-center justify-center opacity-0 fade-in-0 [animation-delay:400ms] [animation-fill-mode:forwards]">
              <div className="flex items-center gap-2 rounded-lg border bg-popover px-4 py-2 text-sm shadow-lg">
                <LoaderCircleIcon className="size-4 animate-spin" />
                Connecting…
              </div>
            </div>
          )}

          {overlay === "launch" && agent && (
            <div className="absolute inset-0 flex items-center justify-center bg-background p-6 text-foreground">
              <LaunchScreen
                agent={agent}
                name={activeKind === "shell" ? "Shell" : agent.displayName}
                state={state}
                onRetry={retry}
              />
            </div>
          )}
        </div>
        {detailsOpen && agent && (
          <DetailsPanel agent={agent} sessions={tabs} connected={ready} />
        )}
      </div>
      <KeyBar handle={handle} />
    </div>
  );
}

/** Always-visible connection state for the open tab (the overlay covers launches). */
function ConnectionDot({ phase, ready }: { phase: string; ready: boolean }) {
  const [label, tone] =
    phase === "reconnecting"
      ? ["Reconnecting", "bg-amber-500 animate-pulse"]
      : phase === "error" || phase === "closed"
        ? ["Disconnected", "bg-destructive"]
        : phase === "exited"
          ? ["Agent exited", "bg-muted-foreground"]
          : ready
            ? ["Connected", "bg-emerald-500"]
            : ["Connecting", "bg-muted-foreground animate-pulse"];
  return (
    <span
      className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground"
      aria-live="polite"
    >
      <span className={cn("size-2 rounded-full", tone)} aria-hidden />
      <span className="hidden sm:inline">{label}</span>
    </span>
  );
}
