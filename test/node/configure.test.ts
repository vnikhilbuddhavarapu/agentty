import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const script = resolve("scripts/configure.ts");
const valid = {
  APP_DOMAIN: "agentty.example.com",
  ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com",
  ACCESS_AUD: "a".repeat(64),
  GATEWAY_DOMAIN: "example.com",
  OWNER_EMAILS: "owner@example.com",
};

function run(env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "agentty-configure-"));
  copyFileSync("wrangler.jsonc", join(dir, "wrangler.jsonc"));
  try {
    execFileSync(process.execPath, [script], {
      cwd: dir,
      env: { PATH: process.env["PATH"] ?? "", ...env },
      stdio: "pipe",
    });
    return {
      ok: true,
      config: readFileSync(join(dir, "wrangler.deploy.jsonc"), "utf8"),
    };
  } catch (error) {
    const stderr =
      error instanceof Error &&
      "stderr" in error &&
      Buffer.isBuffer(error.stderr)
        ? error.stderr.toString()
        : "";
    return { ok: false, config: stderr };
  }
}

describe("scripts/configure.ts", () => {
  it("fills the template's vars and adds the custom-domain route", () => {
    const { ok, config } = run(valid);
    expect(ok).toBe(true);
    expect(config).toContain(
      '"routes": [{ "pattern": "agentty.example.com", "custom_domain": true }]',
    );
    expect(config).toContain('"APP_ORIGIN": "https://agentty.example.com"');
    expect(config).toContain(`"ACCESS_AUD": "${"a".repeat(64)}"`);
    expect(config).toContain('"GATEWAY_DOMAIN": "example.com"');
    expect(config).toContain('"workers_dev": false');
  });

  it("refuses missing or malformed values, naming each one", () => {
    const { ok, config } = run({
      ...valid,
      ACCESS_AUD: "nope",
      APP_DOMAIN: "",
    });
    expect(ok).toBe(false);
    expect(config).toContain("ACCESS_AUD: expected the 64-character AUD tag");
    expect(config).toContain("APP_DOMAIN: expected a hostname");
  });
});
