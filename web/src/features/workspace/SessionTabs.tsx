import {
  MAX_LABEL_LENGTH,
  type SessionInfo,
  type SessionKind,
} from "@shared/api";
import { BotIcon, PlusIcon, SquareTerminalIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/ui/dropdown-menu";

export function SessionTabs({
  agentName,
  sessions,
  active,
  onSelect,
  onNew,
  onClose,
  onRename,
}: {
  agentName: string;
  sessions: SessionInfo[];
  active: string;
  onSelect: (name: string) => void;
  onNew: (kind: SessionKind) => void;
  onClose: (name: string) => void;
  onRename: (name: string, label: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <div
      className="flex min-w-0 items-center gap-1"
      role="tablist"
      aria-label="Terminal sessions"
    >
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
        {sessions.map((s) => {
          const selected = s.name === active;
          const Icon = s.kind === "agent" ? BotIcon : SquareTerminalIcon;
          return (
            <div
              key={s.name}
              className={cn(
                "group flex h-8 shrink-0 items-center gap-1.5 rounded-md border pr-1 pl-2.5 text-sm transition-colors",
                selected
                  ? "border-border bg-accent text-foreground"
                  : "border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground",
              )}
            >
              <Icon className="size-3.5 shrink-0" aria-hidden />
              {editing === s.name ? (
                <input
                  ref={(el) => {
                    el?.focus();
                  }}
                  defaultValue={s.label}
                  maxLength={MAX_LABEL_LENGTH}
                  aria-label="Tab name"
                  className="w-28 bg-transparent outline-none"
                  onBlur={(e) => {
                    const label = e.currentTarget.value.trim();
                    if (label && label !== s.label) onRename(s.name, label);
                    setEditing(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") setEditing(null);
                  }}
                />
              ) : (
                <button
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  title="Double-click to rename"
                  className="max-w-40 truncate outline-none"
                  onClick={() => {
                    onSelect(s.name);
                  }}
                  onDoubleClick={() => {
                    setEditing(s.name);
                  }}
                >
                  {s.label}
                </button>
              )}
              <ConfirmDialog
                trigger={
                  <button
                    type="button"
                    aria-label={`Close ${s.label}`}
                    className="flex size-5 items-center justify-center rounded opacity-60 hover:bg-background hover:opacity-100"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                }
                title={`Close "${s.label}"?`}
                description="This ends the session and anything running in it. Files in the sandbox stay."
                confirmLabel="Close tab"
                destructive
                onConfirm={() => {
                  onClose(s.name);
                }}
              />
            </div>
          );
        })}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="New tab"
          className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <PlusIcon className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem
            onSelect={() => {
              onNew("agent");
            }}
          >
            <BotIcon /> New {agentName} session
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              onNew("shell");
            }}
          >
            <SquareTerminalIcon /> New shell
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
