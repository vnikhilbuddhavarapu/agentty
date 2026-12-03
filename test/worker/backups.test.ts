import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../../src/shared/settings";
import {
  agentPrefix,
  backupKey,
  listBackups,
  ownsKey,
  uploadStream,
} from "../../src/worker/backups/backups";
import { handleApi, type ApiEnv } from "../../src/worker/router";
import {
  fakeBucket,
  fakeConfig,
  fakeRegistry,
  fakeSandboxStub,
} from "./support/fakes";

function streamOf(chunks: number[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const n of chunks) controller.enqueue(new Uint8Array(n).fill(1));
      controller.close();
    },
  });
}

describe("backup keys", () => {
  it("are built under the user's own prefix and agent", () => {
    const key = backupKey("uid-1", "codex", Date.UTC(2026, 11, 2, 10, 0, 0));
    expect(key).toBe("users/uid-1/codex/2026-12-02T10-00-00-000Z.tar.gz");
    expect(ownsKey("uid-1", key, "codex")).toBe(true);
  });

  it("never match another user, another agent, or path tricks", () => {
    const key = backupKey("uid-1", "codex", 0);
    expect(ownsKey("uid-2", key)).toBe(false);
    expect(ownsKey("uid-1", key, "pi")).toBe(false);
    expect(
      ownsKey("uid-1", "users/uid-1/codex/../../uid-2/codex/x.tar.gz"),
    ).toBe(false);
    expect(
      ownsKey("uid-1", "users/uid-10/codex/1970-01-01T00-00-00-000Z.tar.gz"),
    ).toBe(false);
    expect(() => agentPrefix("../x", "codex")).toThrow("Invalid user id");
  });
});

describe("uploadStream", () => {
  it("uploads fixed-size parts with a smaller last part", async () => {
    const { bucket, objects, parts } = fakeBucket();
    const size = await uploadStream(
      bucket,
      "users/u/codex/k.tar.gz",
      streamOf([7, 7, 3]),
      { email: "a@example.com" },
      5,
    );
    expect(size).toBe(17);
    expect(parts[0]).toEqual([5, 5, 5, 2]);
    expect(objects.get("users/u/codex/k.tar.gz")?.customMetadata).toEqual({
      email: "a@example.com",
    });
  });

  it("aborts the upload when the stream fails, leaving nothing behind", async () => {
    const { bucket, objects, aborted } = fakeBucket();
    const failing = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error("tar died"));
      },
    });
    await expect(
      uploadStream(bucket, "users/u/codex/k.tar.gz", failing, {}, 5),
    ).rejects.toThrow("tar died");
    expect(aborted).toEqual(["users/u/codex/k.tar.gz"]);
    expect(objects.size).toBe(0);
  });
});

const call = (env: ApiEnv, method: string, path: string) =>
  handleApi(
    new Request(`http://localhost:5199${path}`, {
      method,
      headers: { origin: "http://localhost:5199" },
    }),
    env,
  );

describe("backup routes", () => {
  const mine = backupKey("dev-uid", "codex", 1000);
  function setup(uid: string) {
    const { bucket, objects } = fakeBucket([
      {
        key: mine.replace("dev-uid", uid),
        meta: { email: "dev@example.com", agent: "codex" },
      },
      {
        key: backupKey("someone-else", "codex", 2000),
        meta: { email: "x@example.com", agent: "codex" },
      },
    ]);
    const env: ApiEnv = {
      ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com",
      ACCESS_AUD: "aud",
      APP_ORIGIN: "http://localhost:5199",
      DEV_IDENTITY_EMAIL: "dev@example.com",
      GATEWAY_DOMAIN: "example.com",
      SANDBOX: { getByName: () => fakeSandboxStub() },
      REGISTRY: fakeRegistry(),
      CONFIG: fakeConfig(DEFAULT_CONFIG),
      BACKUPS: bucket,
    };
    return { env, objects };
  }

  it("lists only the caller's backups and refuses to delete another user's", async () => {
    const me = await (
      await call(setup("x").env, "GET", "/api/me")
    ).json<{ uid: string }>();
    const { env, objects } = setup(me.uid);
    const list = await (
      await call(env, "GET", "/api/agents/codex/backups")
    ).json<{
      backups: { key: string }[];
    }>();
    expect(list.backups.map((b) => b.key)).toEqual([
      mine.replace("dev-uid", me.uid),
    ]);

    const theirs = backupKey("someone-else", "codex", 2000);
    const refused = await call(
      env,
      "DELETE",
      `/api/agents/codex/backups?key=${encodeURIComponent(theirs)}`,
    );
    expect(refused.status).toBe(404);
    expect(objects.has(theirs)).toBe(true);
  });

  it("lets an owner list everyone's backups and delete one, with strict key checks", async () => {
    const { env, objects } = setup("dev-uid");
    const all = await (
      await call(env, "GET", "/api/admin/backups")
    ).json<{
      backups: { email: string }[];
    }>();
    expect(all.backups.map((b) => b.email).toSorted()).toEqual([
      "dev@example.com",
      "x@example.com",
    ]);
    expect(
      (await call(env, "DELETE", "/api/admin/backups?key=users%2F..%2Fsecret"))
        .status,
    ).toBe(400);
    const theirs = backupKey("someone-else", "codex", 2000);
    expect(
      (
        await call(
          env,
          "DELETE",
          `/api/admin/backups?key=${encodeURIComponent(theirs)}`,
        )
      ).status,
    ).toBe(200);
    expect(objects.has(theirs)).toBe(false);
  });

  it("lists newest first across pages", async () => {
    const { bucket } = fakeBucket([
      { key: "users/u/pi/a.tar.gz", uploaded: 1 },
      { key: "users/u/pi/b.tar.gz", uploaded: 3 },
      { key: "users/u/pi/c.tar.gz", uploaded: 2 },
    ]);
    expect(
      (await listBackups(bucket, "users/u/pi/")).map((b) => b.key),
    ).toEqual([
      "users/u/pi/b.tar.gz",
      "users/u/pi/c.tar.gz",
      "users/u/pi/a.tar.gz",
    ]);
  });
});

function envWith(restartAgent: () => Promise<void>): ApiEnv {
  return {
    ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com",
    ACCESS_AUD: "aud",
    APP_ORIGIN: "http://localhost:5199",
    DEV_IDENTITY_EMAIL: "dev@example.com",
    GATEWAY_DOMAIN: "example.com",
    SANDBOX: { getByName: () => fakeSandboxStub({ restartAgent }) },
    REGISTRY: fakeRegistry(),
    CONFIG: fakeConfig(DEFAULT_CONFIG),
    BACKUPS: fakeBucket().bucket,
  };
}

describe("restart agent route", () => {
  it("restarts a running sandbox's agent and refuses when it isn't running", async () => {
    let restarted = 0;
    const ok = await call(
      envWith(() => {
        restarted += 1;
        return Promise.resolve();
      }),
      "POST",
      "/api/agents/codex/restart",
    );
    expect(ok.status).toBe(200);
    expect(restarted).toBe(1);

    const refused = await call(
      envWith(() => Promise.reject(new Error("The sandbox isn't running"))),
      "POST",
      "/api/agents/codex/restart",
    );
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      error: { message: "The sandbox isn't running" },
    });
  });
});
