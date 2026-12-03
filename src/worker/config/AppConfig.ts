import { DurableObject } from "cloudflare:workers";
import type { McpServer } from "../../shared/mcp";
import { DEFAULT_CONFIG, type OwnerConfig } from "../../shared/settings";

const KEY = "config";
const MCP_KEY = "mcpServers";

/** One instance ("global"): the owner's settings, editable without a redeploy. */
export class AppConfig extends DurableObject<Env> {
  /** Stored config, with any field added since it was saved filled from the defaults. */
  get(): OwnerConfig {
    const stored = this.ctx.storage.kv.get<Partial<OwnerConfig>>(KEY);
    return {
      ...DEFAULT_CONFIG,
      ...stored,
      defaults: { ...DEFAULT_CONFIG.defaults, ...stored?.defaults },
      limits: { ...DEFAULT_CONFIG.limits, ...stored?.limits },
      mcp: { ...DEFAULT_CONFIG.mcp, ...stored?.mcp },
    };
  }

  put(config: OwnerConfig): void {
    this.ctx.storage.kv.put(KEY, config);
  }

  /** MCP servers the owner published for everyone (no secrets: values are per user). */
  listMcp(): McpServer[] {
    return this.ctx.storage.kv.get<McpServer[]>(MCP_KEY) ?? [];
  }

  saveMcp(servers: McpServer[]): void {
    this.ctx.storage.kv.put(MCP_KEY, servers);
  }
}
