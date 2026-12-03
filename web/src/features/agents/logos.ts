// Adding an agent logo = dropping `<agent-id>.svg` into assets/agents.
const files = import.meta.glob<string>("../../assets/agents/*.svg", {
  eager: true,
  query: "?raw",
  import: "default",
});

export interface AgentLogo {
  url: string;
  /** Single-colour marks (`currentColor`) are tinted with the theme's text colour. */
  monochrome: boolean;
}

const logos = new Map<string, AgentLogo>(
  Object.entries(files).map(([path, svg]) => [
    path.slice(path.lastIndexOf("/") + 1, -".svg".length),
    {
      url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
      monochrome: svg.includes("currentColor"),
    },
  ]),
);

export function agentLogo(agentId: string): AgentLogo | undefined {
  return logos.get(agentId);
}
