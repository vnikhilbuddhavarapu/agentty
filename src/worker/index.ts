import { jsonError } from "./http";
import { handleApi } from "./router";

export { Outbound } from "./outbound/Outbound";
export { AppConfig } from "./config/AppConfig";
export { UserRegistry } from "./registry/UserRegistry";
export { AgentSandbox } from "./sandbox/AgentSandbox";

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/api/")) {
      return handleApi(request, env);
    }
    return jsonError(404, "not_found", `No route for ${pathname}`);
  },
} satisfies ExportedHandler<Env>;
