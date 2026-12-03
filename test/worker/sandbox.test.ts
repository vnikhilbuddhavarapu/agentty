import { describe, expect, it } from "vitest";
import type { SandboxStatus, SnapshotRecord } from "../../src/shared/api";
import { claudeCode } from "../../src/agents/claude-code";
import { opencode } from "../../src/agents/opencode";
import type { AuthEnv } from "../../src/worker/auth/identity";
import {
  cardStatus,
  handleApi,
  sandboxName,
  type ApiEnv,
} from "../../src/worker/router";
import { SANDBOX_HEADERS } from "../../src/worker/sandbox/AgentSandbox";
import {
  runTerminal,
  type TerminalRequest,
} from "../../src/worker/sandbox/session";
import { parseSessions } from "../../src/worker/sandbox/sessions";
import {
  MAX_SNAPSHOTS,
  restorePoint,
  sleepContainer,
  SNAPSHOT_TTL_MS,
} from "../../src/worker/sandbox/lifecycle";
import {
  createFakeContainer,
  fakeConfig,
  fakeRegistry,
  createFakeSocket,
  fakeOutbound,
  type FakeContainer,
  fakeBucket,
} from "./support/fakes";

const request: TerminalRequest = {
  agent: claudeCode,
  launch: {
    model: "claude-sonnet-5-5",
    autoApprove: true,
    mcp: [],
    gatewayHost: "claude-code.example.com",
  },
  session: "main",
  kind: "agent",
  instance: "standard-3",
  cols: 120,
  rows: 40,
};
const images = { "claude-code": "registry/claude-code@sha256:abc" };

/** The detached `tmux new-session` command that started the agent. */
const created = (c: FakeContainer) =>
  c.execs.find((e) => e.cmd[1] === "new-session")?.cmd ?? [];

const steps = (state: string) =>
  ["identity", "start", "network", "configure", "launch"].flatMap((step) => [
    { type: "status", step, state: "active" },
    { type: "status", step, state },
  ]);

function run(
  container: FakeContainer,
  socket = createFakeSocket(),
  models = new Map<string, string>(),
) {
  const order: string[] = [];
  return runTerminal(
    {
      container,
      socket,
      outbound: fakeOutbound,
      exclusive: async (op) => {
        order.push("exclusive");
        return op();
      },
      onStarted: () => order.push("started"),
      restorePoint: () => null,
      sessionModels: {
        get: (name) => models.get(name),
        set: (name, value) => models.set(name, value),
      },
    },
    request,
  ).then(() => ({ socket, order, models }));
}

describe("start sequence", () => {
  it("cold start: starts offline, intercepts all traffic, writes config, launches the agent", async () => {
    const container = createFakeContainer(images);
    const { socket, order } = await run(container);

    expect(socket.messages().slice(0, 11)).toEqual([
      ...steps("done"),
      { type: "ready", session: "main" },
    ]);
    expect(container.started).toEqual([
      {
        image: images["claude-code"],
        instance: "standard-3",
        enableInternet: false,
      },
    ]);
    expect(container.intercepts).toEqual([
      { kind: "http", addr: "*", binding: fakeOutbound },
      { kind: "https", addr: "*", binding: fakeOutbound },
    ]);
    // Setup files are written through the exclusive queue, never overwritten.
    expect(order).toEqual(["started", "exclusive"]);
    const writes = container.execs.filter((e) => e.cmd[3] === "write");
    expect(writes.map((w) => w.cmd[4])).toEqual([
      "/root/.claude.json",
      "/root/.claude/settings.json",
    ]);

    // The session is created detached, running the agent; the terminal attaches to it.
    const tmux = created(container);
    expect(tmux.slice(0, 11)).toEqual([
      "tmux",
      "new-session",
      "-d",
      "-s",
      "main",
      "-x",
      "120",
      "-y",
      "40",
      "-c",
      "/workspace",
    ]);
    expect(tmux).toContain(
      "NODE_EXTRA_CA_CERTS=/etc/cloudflare/certs/cloudflare-containers-ca.crt",
    );
    expect(tmux).toContain("XDG_RUNTIME_DIR=/tmp/xdg-runtime");
    expect(tmux).toContain(
      "ANTHROPIC_BASE_URL=https://claude-code.example.com/anthropic",
    );
    expect(tmux.slice(-4)).toEqual([
      "claude",
      "--model",
      "claude-sonnet-5-5",
      "--dangerously-skip-permissions",
    ]);
    expect(container.execs.at(-1)?.cmd).toEqual([
      "tmux",
      "attach-session",
      "-t",
      "=main",
    ]);
    expect(container.execs.at(-1)?.options?.pty).toEqual({
      cols: 120,
      rows: 40,
    });
  });

  it("warm start: reuses the container, re-registers intercepts, resumes the agent", async () => {
    const container = createFakeContainer(images, { running: true });
    const { order } = await run(container);
    expect(container.started).toEqual([]);
    expect(order).toEqual(["exclusive"]);
    expect(container.intercepts).toHaveLength(2);
    expect(created(container)).toContain(
      'claude --continue "$@" || exec claude "$@"',
    );
  });

  it("reports a failed step with a retryable error and closes the socket", async () => {
    const container = createFakeContainer({});
    const { socket } = await run(container);

    expect(socket.messages().slice(-3)).toEqual([
      { type: "status", step: "start", state: "active" },
      {
        type: "status",
        step: "start",
        state: "error",
        detail: 'No container image named "claude-code"',
      },
      {
        type: "error",
        code: "unknown_image",
        message: 'No container image named "claude-code"',
        retryable: true,
      },
    ]);
    expect(socket.closed?.code).toBe(1011);
  });
});

function wsRequest(path: string, headers: Record<string, string> = {}) {
  return new Request(`http://localhost:5199${path}`, {
    headers: {
      upgrade: "websocket",
      origin: "http://localhost:5199",
      ...headers,
    },
  });
}

const post = (path: string, origin = "http://localhost:5199") =>
  new Request(`http://localhost:5199${path}`, {
    method: "POST",
    headers: { origin },
  });

describe("terminal routing", () => {
  const authEnv: AuthEnv = {
    ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com",
    ACCESS_AUD: "aud",
    APP_ORIGIN: "http://localhost:5199",
    DEV_IDENTITY_EMAIL: "dev@example.com",
  };

  function setup() {
    const calls: { name: string; request: Request }[] = [];
    const stops: string[] = [];
    const env: ApiEnv = {
      ...authEnv,
      GATEWAY_DOMAIN: "example.com",
      CONFIG: fakeConfig(),
      BACKUPS: fakeBucket().bucket,
      REGISTRY: fakeRegistry(),
      SANDBOX: {
        getByName: (name) => ({
          fetch: (req) => {
            calls.push({ name, request: req });
            return Promise.resolve(new Response("routed"));
          },
          stop: () => {
            stops.push(name);
            return Promise.resolve();
          },
          sessions: () => Promise.resolve([]),
          closeSession: () => Promise.resolve(),
          labelSession: () => Promise.resolve(),
          listSnapshots: () =>
            Promise.resolve({ snapshots: [], next: null, running: false }),
          snapshotNow: () =>
            Promise.reject(new Error("The sandbox isn't running")),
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
    };
    return { env, calls, stops };
  }

  it("stops only the caller's own sandbox, and all of them with stop-all", async () => {
    const { env, stops } = setup();
    const me = await (
      await handleApi(new Request("http://localhost:5199/api/me"), env)
    ).json<{ uid: string }>();

    expect((await handleApi(post("/api/agents/codex/stop"), env)).status).toBe(
      200,
    );
    expect(stops).toEqual([sandboxName(me.uid, "codex")]);

    stops.length = 0;
    expect((await handleApi(post("/api/sandboxes/stop"), env)).status).toBe(
      200,
    );
    expect(stops.toSorted()).toEqual(
      ["claude-code", "codex", "opencode", "pi", "gemini"]
        .map((a) => sandboxName(me.uid, a))
        .toSorted(),
    );
  });

  it("rejects cross-site stop requests (CSRF)", async () => {
    const { env, stops } = setup();
    const responses = await Promise.all(
      ["https://evil.example", ""].map((origin) =>
        handleApi(post("/api/sandboxes/stop", origin), env),
      ),
    );
    expect(responses.map((r) => r.status)).toEqual([403, 403]);
    expect(stops).toEqual([]);
  });

  it("names the sandbox from the verified identity only, ignoring URL input", async () => {
    const { env, calls } = setup();
    const me = await (
      await handleApi(new Request("http://localhost:5199/api/me"), env)
    ).json<{ uid: string }>();

    await handleApi(
      wsRequest(
        "/api/agents/claude-code/ws?session=main&uid=victim&name=victim:claude-code",
        {
          [SANDBOX_HEADERS.agent]: "other-agent",
        },
      ),
      env,
    );

    expect(calls.map((c) => c.name)).toEqual([
      sandboxName(me.uid, "claude-code"),
    ]);
    expect(calls[0]?.request.headers.get(SANDBOX_HEADERS.agent)).toBe(
      "claude-code",
    );
  });

  it.each([
    [
      // The dev identity already refuses foreign Origins (401); with an Access
      // JWT the router's own Origin check answers 403.
      "a cross-site Origin",
      wsRequest("/api/agents/claude-code/ws", {
        origin: "https://evil.example",
      }),
      401,
    ],
    [
      "a non-WebSocket request",
      new Request("http://localhost:5199/api/agents/claude-code/ws"),
      426,
    ],
    ["an unknown agent", wsRequest("/api/agents/nope/ws"), 404],
    [
      "an invalid session name",
      wsRequest("/api/agents/claude-code/ws?session=a:b"),
      400,
    ],
  ])("rejects %s", async (_label, req, status) => {
    const { env, calls } = setup();
    const response = await handleApi(req, env);
    expect(response.status).toBe(status);
    expect(calls).toEqual([]);
  });
});

const at = (
  running: boolean,
  terminals: number,
  lastStartedAt: number | null,
  lastSnapshotAt: number | null,
): SandboxStatus => ({
  running,
  terminals,
  lastStartedAt,
  model: null,
  lastSnapshotAt,
});

describe("card status", () => {
  it.each([
    [at(true, 2, 1, 1), "active"],
    [at(true, 0, 1, null), "idle"],
    [at(false, 0, 1, 2), "sleeping"],
    [at(false, 0, 1, null), "stopped"],
    [at(false, 0, null, null), "not_started"],
  ])("%o is %s", (status, expected) => {
    expect(cardStatus(status)).toBe(expected);
  });
});

const kills = (c: FakeContainer) =>
  c.execs.filter((e) => e.cmd[1] === "kill-session");

describe("model per session", () => {
  it("records the model when it creates the session", async () => {
    const { models } = await run(createFakeContainer(images));
    expect(models.get("main")).toBe("claude-sonnet-5-5");
  });

  it("reattaches without restarting when the model is unchanged", async () => {
    const container = createFakeContainer(images, {
      running: true,
      sessionExists: true,
    });
    await run(
      container,
      createFakeSocket(),
      new Map([["main", "claude-sonnet-5-5"]]),
    );
    expect(kills(container)).toEqual([]);
  });

  it("restarts the agent on a newly chosen model, continuing the conversation", async () => {
    const container = createFakeContainer(images, {
      running: true,
      sessionExists: true,
    });
    const { models } = await run(
      container,
      createFakeSocket(),
      new Map([["main", "claude-haiku-5-5"]]),
    );
    expect(kills(container).map((k) => k.cmd)).toEqual([
      ["tmux", "kill-session", "-t", "=main"],
    ]);
    expect(models.get("main")).toBe("claude-sonnet-5-5");
    const tmux = created(container);
    expect(tmux).toContain('claude --continue "$@" || exec claude "$@"');
    expect(tmux).toContain("claude-sonnet-5-5");
  });
});

describe("start retries", () => {
  it("restarts a new container that fails to come up, then succeeds", async () => {
    const container = createFakeContainer(images);
    let failures = 1;
    container.monitor = () => {
      if (failures > 0) {
        failures -= 1;
        container.setRunning(false);
        return Promise.reject(new Error("Container failed to start"));
      }
      return new Promise<void>(() => {});
    };
    container.exec = ((original) => (cmd, options) =>
      container.running
        ? original(cmd, options)
        : Promise.reject(new Error("not running")))(
      container.exec.bind(container),
    );

    const { socket } = await run(container);

    expect(container.started).toHaveLength(2);
    expect(socket.messages()).toContainEqual({
      type: "ready",
      session: "main",
    });
  });

  it("gives up after three attempts with the real reason", async () => {
    const container = createFakeContainer(images);
    container.monitor = () => {
      container.setRunning(false);
      return Promise.reject(new Error("Container failed to start"));
    };

    const { socket } = await run(container);

    expect(container.started).toHaveLength(3);
    expect(socket.messages().at(-1)).toEqual({
      type: "error",
      code: "start_failed",
      message: "Sandbox failed to start: Container failed to start",
      retryable: true,
    });
  });
});

describe("model switch for agents whose resume ignores --model", () => {
  it("starts a new OpenCode conversation on the chosen model", async () => {
    const container = createFakeContainer(
      { opencode: "registry/opencode@sha256:abc" },
      { running: true, sessionExists: true },
    );
    await runTerminal(
      {
        container,
        socket: createFakeSocket(),
        outbound: fakeOutbound,
        exclusive: (op) => op(),
        onStarted: () => {},
        restorePoint: () => null,
        sessionModels: { get: () => "@cf/qwen/qwen3.8-27b", set: () => {} },
      },
      {
        agent: opencode,
        launch: {
          model: "@cf/zai-org/glm-5.3",
          autoApprove: true,
          mcp: [],
          gatewayHost: "claude-code.example.com",
        },
        session: "main",
        kind: "agent",
        instance: "standard-3",
        cols: 80,
        rows: 24,
      },
    );
    expect(created(container).slice(-3)).toEqual([
      "opencode",
      "--model",
      "workers-ai-gateway/@cf/zai-org/glm-5.3",
    ]);
  });
});

describe("helper commands", () => {
  it("discard their output so exit codes always settle (has-session hang)", async () => {
    const container = createFakeContainer(images, {
      running: true,
      sessionExists: false,
    });
    await run(container);
    // Everything run before the terminal attaches.
    const attach = container.execs.findIndex((e) => e.options?.pty);
    const helpers = container.execs.slice(0, attach);
    expect(
      helpers.map((e) =>
        e.cmd[0] === "sh" ? "write" : e.cmd.slice(0, 2).join(" "),
      ),
    ).toEqual([
      "true",
      "write",
      "write",
      "tmux has-session",
      "rm -f",
      "mkdir -p",
      "tmux new-session",
      "tmux set-option",
      "tmux set-option",
      "tmux bind-key",
      "tmux bind-key",
      "tmux bind-key",
      "tmux bind-key",
      "tmux set-option",
    ]);
    for (const helper of helpers) {
      expect(helper.options).toMatchObject({
        stdout: "ignore",
        stderr: "ignore",
      });
    }
  });
});

describe("session tabs", () => {
  it("creates a shell tab running bash, labelled Shell", async () => {
    const container = createFakeContainer(images, { running: true });
    await runTerminal(
      {
        container,
        socket: createFakeSocket(),
        outbound: fakeOutbound,
        exclusive: (op) => op(),
        onStarted: () => {},
        restorePoint: () => null,
        sessionModels: { get: () => undefined, set: () => {} },
      },
      { ...request, session: "shell-1", kind: "shell" },
    );
    expect(created(container).slice(4, 5)).toEqual(["shell-1"]);
    expect(created(container).slice(-2)).toEqual(["bash", "-l"]);
    const meta = container.execs
      .filter((e) => e.cmd[1] === "set-option" && e.cmd[4]?.startsWith("@sod_"))
      .map((e) => e.cmd.slice(4));
    expect(meta).toEqual([
      ["@sod_kind", "shell"],
      ["@sod_label", "Shell"],
    ]);
  });

  it("parses tmux's session list into tabs", () => {
    expect(
      parseSessions(
        "main|agent|1|Claude Code\nshell-1|shell|0|Build | test\nold||0|\n",
      ),
    ).toEqual([
      { name: "main", kind: "agent", label: "Claude Code", attached: 1 },
      { name: "shell-1", kind: "shell", label: "Build | test", attached: 0 },
      { name: "old", kind: "agent", label: "old", attached: 0 },
    ]);
  });

  it("drops lines whose session name isn't valid (never offers an unopenable tab)", () => {
    expect(
      parseSessions("main_agent_OpenCode_0\n\nBad Name|agent|0|x"),
    ).toEqual([]);
  });
});

const req = (method: string, path: string, body?: unknown) =>
  new Request(`http://localhost:5199${path}`, {
    method,
    headers: {
      origin: "http://localhost:5199",
      "content-type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

describe("session routes", () => {
  const authEnv: AuthEnv = {
    ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com",
    ACCESS_AUD: "aud",
    APP_ORIGIN: "http://localhost:5199",
    DEV_IDENTITY_EMAIL: "dev@example.com",
  };

  function setup() {
    const calls: string[] = [];
    const env: ApiEnv = {
      ...authEnv,
      GATEWAY_DOMAIN: "example.com",
      CONFIG: fakeConfig(),
      BACKUPS: fakeBucket().bucket,
      REGISTRY: fakeRegistry(),
      SANDBOX: {
        getByName: (name) => ({
          fetch: () => Promise.resolve(new Response("")),
          stop: () => Promise.resolve(),
          sessions: () => {
            calls.push(`list ${name}`);
            return Promise.resolve([]);
          },
          closeSession: (s) => {
            calls.push(`close ${name} ${s}`);
            return Promise.resolve();
          },
          labelSession: (s, label) => {
            calls.push(`label ${name} ${s} ${label}`);
            return Promise.resolve();
          },
          listSnapshots: () => {
            calls.push(`snapshots ${name}`);
            return Promise.resolve({
              snapshots: [],
              next: null,
              running: true,
            });
          },
          snapshotNow: () =>
            Promise.reject(new Error("The sandbox isn't running")),
          restore: (id) => {
            calls.push(`restore ${name} ${id}`);
            return Promise.resolve();
          },
          reset: () => {
            calls.push(`reset ${name}`);
            return Promise.resolve();
          },
          events: () => Promise.resolve([]),
          clipboard: () => Promise.resolve(""),
          getSettings: (defaults) => Promise.resolve(defaults),
          putSettings: () => Promise.resolve(),
          backupNow: () => Promise.reject(new Error("no")),
          restartAgent: () => Promise.resolve(),
          restoreBackup: () => Promise.resolve(),
        }),
      },
    };
    return { env, calls };
  }

  it("lists, closes and renames tabs in the caller's own sandbox only", async () => {
    const { env, calls } = setup();
    const me = await (
      await handleApi(new Request("http://localhost:5199/api/me"), env)
    ).json<{
      uid: string;
    }>();
    const own = sandboxName(me.uid, "codex");

    expect(
      (await handleApi(req("GET", "/api/agents/codex/sessions"), env)).status,
    ).toBe(200);
    expect(
      (
        await handleApi(
          req("DELETE", "/api/agents/codex/sessions/shell-1"),
          env,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await handleApi(
          req("PATCH", "/api/agents/codex/sessions/shell-1", {
            label: "Build",
          }),
          env,
        )
      ).status,
    ).toBe(200);
    expect(calls).toEqual([
      `list ${own}`,
      `close ${own} shell-1`,
      `label ${own} shell-1 Build`,
    ]);
  });

  it("rejects bad names, bad labels and cross-site changes", async () => {
    const { env, calls } = setup();
    const statuses = await Promise.all([
      handleApi(
        req("PATCH", "/api/agents/codex/sessions/shell-1", { label: "" }),
        env,
      ),
      handleApi(
        req("PATCH", "/api/agents/codex/sessions/shell-1", {
          label: "x".repeat(41),
        }),
        env,
      ),
      handleApi(
        new Request("http://localhost:5199/api/agents/codex/sessions/shell-1", {
          method: "DELETE",
          headers: { origin: "https://evil.example" },
        }),
        env,
      ),
      handleApi(req("DELETE", "/api/agents/nope/sessions/shell-1"), env),
    ]).then((rs) => rs.map((r) => r.status));
    expect(statuses).toEqual([400, 400, 403, 404]);
    expect(calls).toEqual([]);
  });
});

describe("restore from snapshot", () => {
  const record = {
    id: "snap-9",
    size: 1,
    createdAt: 1,
    reason: "auto" as const,
    image: images["claude-code"],
  };
  function deps(container: FakeContainer, restored: unknown[]) {
    return {
      container,
      socket: createFakeSocket(),
      outbound: fakeOutbound,
      exclusive: <T>(op: () => Promise<T>) => op(),
      onStarted: (r: unknown) => {
        restored.push(r);
      },
      restorePoint: () => record,
      sessionModels: { get: () => undefined, set: () => {} },
    };
  }

  it("starts from the snapshot and resumes the agent's conversation", async () => {
    const container = createFakeContainer(images);
    const restored: unknown[] = [];
    await runTerminal(deps(container, restored), request);

    expect(container.started).toEqual([
      {
        containerSnapshot: { id: "snap-9" },
        instance: "standard-3",
        enableInternet: false,
      },
    ]);
    expect(restored).toEqual([record]);
    expect(created(container)).toContain(
      'claude --continue "$@" || exec claude "$@"',
    );
  });

  it("retries a snapshot that fails to start (transient), then restores it", async () => {
    const container = createFakeContainer(images);
    let calls = 0;
    container.monitor = () => {
      calls += 1;
      if (calls === 1) {
        container.setRunning(false);
        return Promise.reject(new Error("Container failed to start"));
      }
      return new Promise<void>(() => {});
    };
    const original = container.exec.bind(container);
    container.exec = (cmd, options) =>
      container.running
        ? original(cmd, options)
        : Promise.reject(new Error("not running"));
    const restored: unknown[] = [];
    await runTerminal(deps(container, restored), request);

    expect(
      container.started.map((s) => ("image" in s ? "image" : "snapshot")),
    ).toEqual(["snapshot", "snapshot"]);
    expect(restored).toEqual([record]);
  });

  it("falls back to a clean start after the snapshot fails every attempt, with the reason", async () => {
    const container = createFakeContainer(images);
    container.monitor = () => {
      if (
        container.started.at(-1) &&
        "image" in (container.started.at(-1) ?? {})
      ) {
        return new Promise<void>(() => {});
      }
      container.setRunning(false);
      return Promise.reject(new Error("snapshot expired"));
    };
    const original = container.exec.bind(container);
    container.exec = (cmd, options) =>
      container.running
        ? original(cmd, options)
        : Promise.reject(new Error("not running"));
    const reasons: unknown[] = [];
    await runTerminal(
      {
        ...deps(container, []),
        onStarted: (r: unknown, why?: string) => {
          reasons.push([r, why]);
        },
      },
      request,
    );

    expect(
      container.started.map((s) => ("image" in s ? "image" : "snapshot")),
    ).toEqual(["snapshot", "snapshot", "snapshot", "image"]);
    expect(reasons).toEqual([
      [null, "Sandbox failed to start: snapshot expired"],
    ]);
  });
});

const rec = (id: string, image: string, createdAt: number) => ({
  id,
  size: 1,
  createdAt,
  reason: "auto" as const,
  image,
});

describe("snapshot lifecycle", () => {
  it("restores the newest snapshot of the same image within 30 days", () => {
    const now = SNAPSHOT_TTL_MS + 100;
    const records = [
      rec("new-other-image", "img:v2", now),
      rec("ok", "img:v1", now - 50),
      rec("old", "img:v1", 1),
    ];
    expect(restorePoint(records, "img:v1", now)?.id).toBe("ok");
    expect(
      restorePoint([rec("expired", "img:v1", 1)], "img:v1", now),
    ).toBeNull();
    expect(restorePoint(records, "img:v3", now)).toBeNull();
  });

  it("flushes, snapshots, records (newest first, capped), then stops", async () => {
    const container = createFakeContainer(images, { running: true });
    let saved: SnapshotRecord[] = Array.from(
      { length: MAX_SNAPSHOTS },
      (_, i) => rec(`old-${i}`, "img", i),
    );
    const record = await sleepContainer(
      container,
      {
        list: () => saved,
        save: (r) => {
          saved = r;
        },
      },
      { reason: "manual", image: "img", now: 42 },
    );

    expect(container.execs.map((e) => e.cmd)).toEqual([["sync"]]);
    expect(container.snapshots).toEqual([
      { id: "snap-1", size: 1024, name: "manual-42" },
    ]);
    expect(record).toEqual({
      id: "snap-1",
      size: 1024,
      createdAt: 42,
      reason: "manual",
      image: "img",
    });
    expect(saved).toHaveLength(MAX_SNAPSHOTS);
    expect(saved[0]).toEqual(record);
    expect(container.destroyed).toBe(1);
  });

  it("keeps the container running when the snapshot fails", async () => {
    const container = createFakeContainer(images, { running: true });
    container.snapshotContainer = () => Promise.reject(new Error("quota"));
    await expect(
      sleepContainer(
        container,
        { list: () => [], save: () => {} },
        { reason: "auto", image: "img", now: 1 },
      ),
    ).rejects.toThrow("quota");
    expect(container.destroyed).toBe(0);
  });
});

describe("snapshot routes", () => {
  const authEnv: AuthEnv = {
    ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com",
    ACCESS_AUD: "aud",
    APP_ORIGIN: "http://localhost:5199",
    DEV_IDENTITY_EMAIL: "dev@example.com",
  };

  it("acts on the caller's own sandbox; refusals come back as 409 with the reason", async () => {
    const calls: string[] = [];
    const env: ApiEnv = {
      ...authEnv,
      GATEWAY_DOMAIN: "example.com",
      CONFIG: fakeConfig(),
      BACKUPS: fakeBucket().bucket,
      REGISTRY: fakeRegistry(),
      SANDBOX: {
        getByName: (name) => ({
          fetch: () => Promise.resolve(new Response("")),
          stop: () => Promise.resolve(),
          sessions: () => Promise.resolve([]),
          closeSession: () => Promise.resolve(),
          labelSession: () => Promise.resolve(),
          listSnapshots: () =>
            Promise.resolve({ snapshots: [], next: null, running: false }),
          snapshotNow: () =>
            Promise.reject(new Error("The sandbox isn't running")),
          restore: (id) => {
            calls.push(`restore ${name} ${id}`);
            return Promise.resolve();
          },
          reset: () => {
            calls.push(`reset ${name}`);
            return Promise.resolve();
          },
          events: () => Promise.resolve([]),
          clipboard: () => Promise.resolve(""),
          getSettings: (defaults) => Promise.resolve(defaults),
          putSettings: () => Promise.resolve(),
          backupNow: () => Promise.reject(new Error("no")),
          restartAgent: () => Promise.resolve(),
          restoreBackup: () => Promise.resolve(),
        }),
      },
    };
    const me = await (
      await handleApi(new Request("http://localhost:5199/api/me"), env)
    ).json<{ uid: string }>();
    const own = sandboxName(me.uid, "opencode");

    const [list, snap, restore, reset, foreign] = await Promise.all([
      handleApi(req("GET", "/api/agents/opencode/snapshots"), env),
      handleApi(req("POST", "/api/agents/opencode/snapshots"), env),
      handleApi(
        req("POST", "/api/agents/opencode/snapshots/snap-7/restore"),
        env,
      ),
      handleApi(req("POST", "/api/agents/opencode/reset"), env),
      handleApi(
        new Request("http://localhost:5199/api/agents/opencode/reset", {
          method: "POST",
          headers: { origin: "https://evil.example" },
        }),
        env,
      ),
    ]);
    expect([
      list.status,
      snap.status,
      restore.status,
      reset.status,
      foreign.status,
    ]).toEqual([200, 409, 200, 200, 403]);
    expect(await snap.json()).toMatchObject({
      error: { message: "The sandbox isn't running" },
    });
    expect(calls.toSorted()).toEqual([`reset ${own}`, `restore ${own} snap-7`]);
  });
});

describe("next start choice", () => {
  const records: SnapshotRecord[] = [
    rec("newest", "img", 30),
    rec("older", "img", 20),
  ];

  it("Restore picks the chosen snapshot, Reset starts clean, default is the newest", () => {
    expect(
      restorePoint(records, "img", 40, { mode: "snapshot", id: "older" })?.id,
    ).toBe("older");
    expect(restorePoint(records, "img", 40, { mode: "clean" })).toBeNull();
    expect(restorePoint(records, "img", 40)?.id).toBe("newest");
    // A chosen snapshot that's gone falls back to the newest usable one.
    expect(
      restorePoint(records, "img", 40, { mode: "snapshot", id: "gone" })?.id,
    ).toBe("newest");
  });
});
