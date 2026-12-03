import { describe, expect, it } from "vitest";
import { objectAt, readWranglerConfig } from "./support/wrangler-config";

const config = readWranglerConfig();
const vars = objectAt(config, "vars");

describe("wrangler.jsonc security guards", () => {
  it("disables workers.dev so Access cannot be bypassed", () => {
    expect(config["workers_dev"]).toBe(false);
  });

  it("disables preview URLs so Access cannot be bypassed", () => {
    expect(config["preview_urls"]).toBe(false);
  });

  // The key must exist so Wrangler loads the .dev.vars override locally, but the
  // deployed value stays empty and APP_ORIGIN stays the https production origin.
  it("never enables the local-only dev identity in deployed config", () => {
    const devKeys = Object.entries(vars).filter(([key]) =>
      key.startsWith("DEV_IDENTITY"),
    );
    expect(devKeys).toEqual([["DEV_IDENTITY_EMAIL", ""]]);
    const origin = new URL(String(vars["APP_ORIGIN"]));
    expect(origin.protocol).toBe("https:");
    expect(["localhost", "127.0.0.1", "[::1]"]).not.toContain(origin.hostname);
  });

  it("never puts secret-looking values in plain vars", () => {
    const secretLike = Object.keys(vars).filter((key) =>
      /TOKEN|SECRET|PASSWORD|API_KEY/i.test(key),
    );
    expect(secretLike).toEqual([]);
  });

  it("routes API paths to the Worker before static assets", () => {
    expect(objectAt(config, "assets")["run_worker_first"]).toEqual(["/api/*"]);
  });
});
