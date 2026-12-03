import { beforeAll, describe, expect, it } from "vitest";
import { authenticate, type AuthEnv } from "../../src/worker/auth/identity";
import { devIdentity } from "../../src/worker/auth/dev-identity";
import {
  AUD,
  createAccessSigner,
  TEAM_DOMAIN,
  type AccessSigner,
} from "./support/access-jwt";

const accessEnv: AuthEnv = {
  ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
  ACCESS_AUD: AUD,
  APP_ORIGIN: "https://sandbox.example.com",
};

const devEnv: AuthEnv = {
  ...accessEnv,
  APP_ORIGIN: "http://localhost:5199",
  DEV_IDENTITY_EMAIL: "Dev@Example.com",
};

function withToken(
  token: string,
  url = "https://sandbox.example.com/api/me",
): Request {
  return new Request(url, { headers: { "cf-access-jwt-assertion": token } });
}

describe("Access JWT", () => {
  let signer: AccessSigner;
  beforeAll(async () => {
    signer = await createAccessSigner();
  });

  it("accepts a valid token and maps email, sub and name", async () => {
    const token = await signer.sign({ name: "Ada" });
    const result = await authenticate(
      withToken(token),
      accessEnv,
      signer.getKey,
    );
    expect(result).toEqual({
      ok: true,
      identity: {
        email: "ada@example.com",
        uid: "sub-ada",
        name: "Ada",
        source: "access",
      },
    });
  });

  it.each([
    ["expired", { expiresIn: Math.floor(Date.now() / 1000) - 60 }],
    ["not yet valid", { notBefore: "10m" }],
    ["for another application (AUD)", { audience: "other-aud" }],
    [
      "from another team (issuer)",
      { issuer: "https://evil.cloudflareaccess.com" },
    ],
  ])("rejects a token that is %s", async (_label, options) => {
    const token = await signer.sign({}, options);
    const result = await authenticate(
      withToken(token),
      accessEnv,
      signer.getKey,
    );
    expect(result).toMatchObject({
      ok: false,
      status: 401,
      code: "invalid_token",
    });
  });

  it("rejects a token signed by a different key", async () => {
    const other = await createAccessSigner();
    const token = await other.sign();
    const result = await authenticate(
      withToken(token),
      accessEnv,
      signer.getKey,
    );
    expect(result).toMatchObject({ ok: false, status: 401 });
  });

  it("rejects a token without an email", async () => {
    const token = await signer.sign({ email: "" });
    const result = await authenticate(
      withToken(token),
      accessEnv,
      signer.getKey,
    );
    expect(result).toMatchObject({ ok: false, status: 401 });
  });

  it("rejects requests with no token and no dev identity", async () => {
    const result = await authenticate(
      new Request("https://sandbox.example.com/api/me"),
      accessEnv,
      signer.getKey,
    );
    expect(result).toMatchObject({
      ok: false,
      status: 401,
      code: "unauthenticated",
    });
  });

  it("fails closed when the AUD is not configured", async () => {
    const token = await signer.sign();
    const result = await authenticate(
      withToken(token),
      { ...accessEnv, ACCESS_AUD: "" },
      signer.getKey,
    );
    expect(result).toMatchObject({
      ok: false,
      status: 500,
      code: "auth_not_configured",
    });
  });
});

describe("dev identity (local only)", () => {
  const local = "http://localhost:5199/api/me";

  it("is accepted on localhost with a loopback APP_ORIGIN", async () => {
    const identity = await devIdentity(new Request(local), devEnv);
    expect(identity).toMatchObject({ email: "dev@example.com", source: "dev" });
    expect(identity?.uid).toMatch(/^dev:[0-9a-f]{64}$/);
  });

  it.each([
    [
      "DEV_IDENTITY_EMAIL is unset",
      local,
      { ...devEnv, DEV_IDENTITY_EMAIL: "" },
      {},
    ],
    [
      "the host is not loopback",
      "https://sandbox.example.com/api/me",
      devEnv,
      {},
    ],
    [
      "APP_ORIGIN is the production origin",
      local,
      { ...devEnv, APP_ORIGIN: accessEnv.APP_ORIGIN },
      {},
    ],
    [
      "an Access JWT header is present",
      local,
      devEnv,
      { "cf-access-jwt-assertion": "x" },
    ],
    [
      "a WebSocket upgrade has a foreign Origin",
      local,
      devEnv,
      { upgrade: "websocket", origin: "http://evil.localhost" },
    ],
  ])("is rejected when %s", async (_label, url, env, headers) => {
    expect(await devIdentity(new Request(url, { headers }), env)).toBeNull();
  });

  it("allows a WebSocket upgrade from APP_ORIGIN", async () => {
    const request = new Request(local, {
      headers: { upgrade: "websocket", origin: "http://localhost:5199" },
    });
    expect(await devIdentity(request, devEnv)).not.toBeNull();
  });
});
