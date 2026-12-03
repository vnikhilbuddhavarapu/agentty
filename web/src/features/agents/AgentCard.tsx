import type { AgentSummary } from "@shared/api";
import { PlayIcon, RotateCwIcon, SquareIcon } from "lucide-react";
import { useId, useState } from "react";
import { useNavigate } from "react-router";
import { useStopSandboxes } from "@/lib/queries";
import { timeAgo } from "@/lib/utils";
import { Button } from "@/ui/button";
import { Card } from "@/ui/card";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/select";
import { AgentLogo } from "./AgentLogo";
import { StatusBadge } from "./StatusBadge";

export const STOP_WARNING =
  "This saves a snapshot of the sandbox's files, then ends every session and stops billing. Resume restores the files and continues the agent's conversation.";

export function AgentCard({ agent }: { agent: AgentSummary }) {
  const [model, setModel] = useState(agent.currentModel ?? agent.defaultModel);
  const modelLabelId = useId();
  const navigate = useNavigate();
  const stop = useStopSandboxes();

  const running = agent.status === "active" || agent.status === "idle";
  const labelOf = (id: string | null) =>
    agent.models.find((m) => m.id === id)?.label ?? id ?? "";
  // Opening a running sandbox never changes it; a different model is an explicit restart.
  const restart =
    running && agent.currentModel !== null && model !== agent.currentModel;
  const open = () => {
    void navigate(`/agents/${agent.id}?model=${encodeURIComponent(model)}`);
  };

  return (
    <Card className="group relative overflow-hidden transition-all duration-300 hover:-translate-y-0.5 hover:shadow-xl">
      <div
        className="pointer-events-none absolute -top-24 -right-24 size-56 rounded-full opacity-10 blur-3xl transition-opacity duration-300 group-hover:opacity-20"
        style={{ backgroundColor: agent.accentColor }}
        aria-hidden
      />

      <div className="flex items-start justify-between gap-3">
        <div className="flex size-12 items-center justify-center rounded-xl border bg-background shadow-xs">
          <AgentLogo
            agentId={agent.id}
            name={agent.displayName}
            accentColor={agent.accentColor}
            className="size-7 text-lg"
          />
        </div>
        <StatusBadge status={agent.status} />
      </div>

      <div className="space-y-1.5">
        <h2 className="text-lg font-semibold tracking-tight">
          {agent.displayName}
        </h2>
        <p className="text-sm text-muted-foreground">{agent.description}</p>
      </div>

      <div className="mt-auto space-y-3">
        <div className="space-y-1.5">
          <span
            id={modelLabelId}
            className="text-xs font-medium text-muted-foreground"
          >
            Model
          </span>
          <Select value={model} onValueChange={setModel}>
            <SelectTrigger aria-labelledby={modelLabelId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {agent.models.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {running && agent.currentModel !== null && (
            <p className="text-xs text-muted-foreground">
              Started with {labelOf(agent.currentModel)}
            </p>
          )}
          {agent.status === "sleeping" && agent.lastSnapshotAt !== null && (
            <p className="text-xs text-muted-foreground">
              Saved {timeAgo(agent.lastSnapshotAt)}
            </p>
          )}
        </div>

        <div className="flex gap-2">
          {restart ? (
            <ConfirmDialog
              trigger={
                <Button className="flex-1">
                  <RotateCwIcon />
                  Restart with {labelOf(model)}
                </Button>
              }
              title={`Restart ${agent.displayName}?`}
              description={`The running agent restarts on ${labelOf(model)}. Files in the sandbox stay; the agent continues its last conversation where it supports that.`}
              confirmLabel="Restart"
              onConfirm={open}
            />
          ) : (
            <Button className="flex-1" onClick={open}>
              <PlayIcon />
              {running
                ? "Open"
                : agent.status === "sleeping"
                  ? "Resume"
                  : "Launch"}
            </Button>
          )}
          {running && (
            <ConfirmDialog
              trigger={
                <Button
                  variant="outline"
                  size="icon"
                  aria-label={`Stop ${agent.displayName} sandbox`}
                  title="Stop sandbox"
                  disabled={stop.isPending}
                >
                  <SquareIcon />
                </Button>
              }
              title={`Stop the ${agent.displayName} sandbox?`}
              description={STOP_WARNING}
              confirmLabel="Stop sandbox"
              destructive
              onConfirm={() => {
                stop.mutate(agent.id);
              }}
            />
          )}
        </div>
      </div>
    </Card>
  );
}
