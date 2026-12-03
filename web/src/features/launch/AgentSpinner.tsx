import { AgentLogo } from "@/features/agents/AgentLogo";
import { cn } from "@/lib/utils";

/** Agent logo inside a spinning accent ring; the ring stops when `spinning` is false. */
export function AgentSpinner({
  agentId,
  name,
  accentColor,
  spinning,
  failed = false,
}: {
  agentId: string;
  name: string;
  accentColor: string;
  spinning: boolean;
  failed?: boolean;
}) {
  return (
    <div className="relative size-24" role="presentation">
      <div
        className="absolute inset-0 rounded-full opacity-30 blur-2xl transition-opacity"
        style={{ backgroundColor: failed ? "var(--destructive)" : accentColor }}
      />
      <div
        className={cn(
          "absolute inset-0 rounded-full p-[3px] motion-reduce:animate-none",
          spinning && "animate-spin [animation-duration:1.4s]",
        )}
        style={{
          background: failed
            ? "var(--destructive)"
            : `conic-gradient(from 0deg, transparent 0deg, ${accentColor} 300deg, transparent 360deg)`,
        }}
      >
        <div className="size-full rounded-full bg-background" />
      </div>
      <div className="absolute inset-[10px] flex items-center justify-center rounded-full border bg-card shadow-sm">
        <AgentLogo
          agentId={agentId}
          name={name}
          accentColor={accentColor}
          className={cn(
            "size-9 text-2xl",
            spinning && "animate-pulse [animation-duration:2s]",
          )}
        />
      </div>
    </div>
  );
}
