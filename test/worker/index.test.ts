import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { AgentsResponse, ErrorBody, Me } from "../../src/shared/api";
import { handleApi, type ApiEnv } from "../../src/worker/router";
import { fakeConfig, fakeRegistry, fakeBucket } from "./support/fakes";

const devEnv: ApiEnv = {
  ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com",
  ACCESS_AUD: "aud",
  APP_ORIGIN: "http://localhost:5199",
  DEV_IDENTITY_EMAIL: "dev@example.com",
  GATEWAY_DOMAIN: "example.com",
  SANDBOX: {
    getByName: () => ({
      fetch: () => Promise.reject(new Error("not used in these tests")),
      stop: () => Promise.resolve(),
      sessions: () => Promise.resolve([]),
      closeSession: () => Promise.resolve(),
      labelSession: () => Promise.resolve(),
      listSnapshots: () =>
        Promise.resolve({ snapshots: [], next: null, running: false }),
      snapshotNow: () => Promise.reject(new Error("The sandbox isn't running")),
      restore: () => Promise.resolve(),
      reset: () => Promise.resolve(),
      events: () => Promise.resolve([]),
      clipboard: () => Promise.resolve(""),
      getSettings: (defaults) => Promise.resolve(defaults),
      putSettings: () => Promise.resolve(),
      backupNow: () => Promise.reject(new Error("no")),
      restartAgent: () => Promise.resolve(),
      restoreBackup: () => Promise.resolve(),
    }),
  },
  CONFIG: fakeConfig(),
  BACKUPS: fakeBucket().bucket,
  // The home page reads only the user's registry (never wakes sandboxes).
  REGISTRY: fakeRegistry({
    codex: {
      running: true,
      terminals: 1,
      lastStartedAt: 1,
      model: "gpt-6-luna",
      lastSnapshotAt: null,
    },
    opencode: {
      running: false,
      terminals: 0,
      lastStartedAt: 1,
      model: null,
      lastSnapshotAt: 5,
    },
  }),
};

function api(path: string, method = "GET"): Promise<Response> {
  return handleApi(
    new Request(`http://localhost:5199${path}`, { method }),
    devEnv,
  );
}

describe("API", () => {
  it("rejects unauthenticated requests with the deployed config", async () => {
    const response = await exports.default.fetch(
      "https://sandbox.example.com/api/me",
    );
    expect(response.status).toBe(401);
    const body: ErrorBody = await response.json();
    expect(body.error.code).toBe("unauthenticated");
  });

  it("GET /api/me returns the caller's identity, uncached", async () => {
    const response = await api("/api/me");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body: Me = await response.json();
    expect(body).toMatchObject({ email: "dev@example.com", name: null });
    expect(body.uid).toMatch(/^dev:/);
  });

  it("GET /api/agents lists the registry with defaults", async () => {
    const body: AgentsResponse = await (await api("/api/agents")).json();
    expect(body.agents.map((a) => a.id)).toEqual([
      "claude-code",
      "codex",
      "opencode",
      "pi",
      "gemini",
    ]);
    expect(body.agents[0]).toMatchObject({
      defaultModel: "claude-sonnet-5-5",
      status: "not_started",
    });
    // Real state per sandbox from the registry; no entry means never started.
    expect(body.agents.map((a) => a.status)).toEqual([
      "not_started",
      "active",
      "sleeping",
      "not_started",
      "not_started",
    ]);
    // The card preselects the model the session runs.
    expect(body.agents.map((a) => a.currentModel)).toEqual([
      null,
      "gpt-6-luna",
      null,
      null,
      null,
    ]);
    expect(body.agents.map((a) => a.lastSnapshotAt)).toEqual([
      null,
      null,
      5,
      null,
      null,
    ]);
  });

  it("returns 404 and 405 as JSON", async () => {
    expect((await api("/api/nope")).status).toBe(404);
    expect((await api("/api/me", "POST")).status).toBe(405);
  });
});
