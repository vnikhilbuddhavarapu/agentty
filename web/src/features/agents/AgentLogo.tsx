import { cn } from "@/lib/utils";
import { agentLogo } from "./logos";

export function AgentLogo({
  agentId,
  name,
  accentColor,
  className,
}: {
  agentId: string;
  name: string;
  accentColor: string;
  className?: string;
}) {
  const logo = agentLogo(agentId);
  if (logo?.monochrome) {
    return (
      <span
        className={cn("block bg-foreground", className)}
        style={{ mask: `url("${logo.url}") center / contain no-repeat` }}
        aria-hidden
      />
    );
  }
  if (logo) {
    return <img src={logo.url} alt="" className={className} />;
  }
  return (
    <span
      className={cn(
        "flex items-center justify-center font-semibold",
        className,
      )}
      style={{ color: accentColor }}
      aria-hidden
    >
      {name.charAt(0)}
    </span>
  );
}
