import { WorkerEntrypoint } from "cloudflare:workers";
import { getAgent } from "../../agents";
import {
  serviceTokenAuth,
  stripClientCredentials,
  type GatewayAuth,
} from "./gateway-auth";
import {
  matchesServer,
  toolCalls,
  type McpLaunchServer,
} from "../../shared/mcp";
import type { NetworkSettings } from "../../shared/settings";
import { decide } from "./policy";

/** Who the sandbox belongs to; set by the AgentSandbox when it registers the intercept. */
export interface OutboundProps {
  uid: string;
  email: string;
  agentId: string;
  sandboxId: string;
  session: string;
  /** The sandbox's firewall; re-registered with new props when it changes (live). */
  network: NetworkSettings;
  /** This agent's AI Gateway custom domain (from GATEWAY_DOMAIN). */
  gatewayHost: string;
  /** Ready MCP servers with this user's header values (never sent to the sandbox). */
  mcp: McpLaunchServer[];
}

export interface ToolCallRecord {
  server: string;
  tools: string[];
  status: number;
  ms: number;
}

export interface OutboundDeps {
  auth: GatewayAuth | null;
  upstream: (request: Request) => Promise<Response>;
  log: (entry: Record<string, string>) => void;
  /** Records an MCP tools/call for the sandbox's Activity and logs. */
  onToolCall: (record: ToolCallRecord) => void;
  now: () => number;
  /** A valid OAuth access token for this user and server (refreshed as needed), or null. */
  accessToken: (server: McpLaunchServer) => Promise<string | null>;
}

function text(status: number, message: string): Response {
  return new Response(`${message}\n`, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

/** Policy for every HTTP/HTTPS request leaving a sandbox */
export async function handleOutbound(
  request: Request,
  props: OutboundProps,
  deps: OutboundDeps,
): Promise<Response> {
  const url = new URL(request.url);
  const agent = getAgent(props.agentId);
  if (!agent) {
    return text(403, "Unknown sandbox agent");
  }

  const server = props.mcp.find((s) => matchesServer(url, s));
  if (server) return forwardMcp(request, server, deps);

  const decision = decide(url, agent, props.network, props.gatewayHost);
  if (decision.kind === "deny") {
    deps.log({
      sandbox: props.sandboxId,
      host: url.hostname,
      decision: "deny",
    });
    return text(decision.status, decision.message);
  }
  if (decision.kind === "allow") {
    return deps.upstream(request);
  }

  if (!deps.auth) {
    return text(500, "Gateway credentials are not configured");
  }
  const headers = new Headers(request.headers);
  stripClientCredentials(headers);
  deps.auth.apply(headers);
  // At most 5 keys; AI Gateway ignores the rest. Values come from the verified JWT.
  headers.set(
    "cf-aig-metadata",
    JSON.stringify({
      user: props.email,
      uid: props.uid,
      agent: props.agentId,
      sandbox: props.sandboxId,
      session: props.session,
    }),
  );
  return deps.upstream(new Request(request, { headers, redirect: "manual" }));
}

/**
 * MCP servers are reachable in every network mode (the user configured them).
 * Client credentials are replaced with this user's header values, and each
 * tools/call is recorded with its status and duration.
 */
async function forwardMcp(
  request: Request,
  server: McpLaunchServer,
  deps: OutboundDeps,
): Promise<Response> {
  const headers = new Headers(request.headers);
  stripClientCredentials(headers);
  for (const [name, value] of Object.entries(server.headers)) {
    headers.set(name, value);
  }
  if (server.oauth) {
    const token = await deps.accessToken(server);
    // 403 without WWW-Authenticate, so agents don't start their own login.
    if (!token) {
      return Response.json(
        {
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32001,
            message: `Sign in to ${server.name} again in agentty → Connections`,
          },
        },
        { status: 403 },
      );
    }
    headers.set("authorization", `Bearer ${token}`);
  }
  const tools =
    request.method === "POST"
      ? toolCalls(
          await request
            .clone()
            .json()
            .catch(() => null),
        )
      : [];
  const started = deps.now();
  const response = await deps.upstream(
    new Request(request, { headers, redirect: "manual" }),
  );
  if (tools.length > 0) {
    deps.onToolCall({
      server: server.name,
      tools,
      status: response.status,
      ms: deps.now() - started,
    });
  }
  return response;
}

export class Outbound extends WorkerEntrypoint<Env, OutboundProps> {
  override fetch(request: Request): Promise<Response> {
    const { ACCESS_SERVICE_TOKEN_ID: id, ACCESS_SERVICE_TOKEN_SECRET: secret } =
      this.env;
    return handleOutbound(request, this.ctx.props, {
      auth: id && secret ? serviceTokenAuth(id, secret) : null,
      upstream: (req) => fetch(req),
      log: (entry) => {
        console.warn(JSON.stringify({ event: "outbound_denied", ...entry }));
      },
      now: () => Date.now(),
      accessToken: (server) =>
        server.oauth
          ? this.env.REGISTRY.getByName(this.ctx.props.uid).accessToken(
              server.id,
              server.oauth,
            )
          : Promise.resolve(null),
      onToolCall: (record) => {
        const { uid, email, agentId, sandboxId } = this.ctx.props;
        console.info(
          JSON.stringify({
            event: "mcp_tool_call",
            user: email,
            uid,
            agent: agentId,
            sandbox: sandboxId,
            ...record,
          }),
        );
        const sandbox = this.env.SANDBOX.get(
          this.env.SANDBOX.idFromString(sandboxId),
        );
        this.ctx.waitUntil(sandbox.recordToolCall(record).catch(() => {}));
      },
    });
  }
}
