import { TriangleAlertIcon } from "lucide-react";
import { StatusScreen } from "@/app/StatusScreen";
import { useAgents } from "@/lib/queries";
import { Skeleton } from "@/ui/skeleton";
import { AgentCard } from "./AgentCard";

const GRID = "grid gap-5 sm:grid-cols-2 lg:grid-cols-3";

export function AgentGrid() {
  const agents = useAgents();

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
      <section aria-labelledby="agents-heading" className="space-y-8">
        <div className="space-y-2">
          <h1
            id="agents-heading"
            className="text-2xl font-semibold tracking-tight sm:text-3xl"
          >
            Pick a coding agent
          </h1>
          <p className="text-muted-foreground">
            Each agent runs in your own private sandbox with a live terminal.
          </p>
        </div>

        {agents.isPending ? (
          <div className={GRID}>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-72 rounded-xl" />
            ))}
          </div>
        ) : agents.isError ? (
          <StatusScreen
            icon={<TriangleAlertIcon />}
            title="Couldn't load agents"
          >
            {agents.error.message}
          </StatusScreen>
        ) : (
          <div
            className={`${GRID} animate-in duration-500 fade-in-0 slide-in-from-bottom-2`}
          >
            {agents.data.agents.map((agent) => (
              <AgentCard key={agent.id} agent={agent} />
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
