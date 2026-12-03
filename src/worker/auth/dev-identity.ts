import type { Identity } from "./types";

export interface DevIdentityEnv {
  DEV_IDENTITY_EMAIL?: string;
  APP_ORIGIN: string;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function isLoopbackOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/**
 * Local-dev identity. Every condition must hold, so a leaked DEV_IDENTITY_EMAIL
 * in production is inert: production APP_ORIGIN is https and not loopback, and
 * Access always adds a JWT header.
 */
export async function devIdentity(
  request: Request,
  env: DevIdentityEnv,
): Promise<Identity | null> {
  const email = env.DEV_IDENTITY_EMAIL?.trim().toLowerCase() ?? "";
  if (email === "") return null;
  if (!LOOPBACK_HOSTS.has(new URL(request.url).hostname)) return null;
  if (!isLoopbackOrigin(env.APP_ORIGIN)) return null;
  if (request.headers.has("cf-access-jwt-assertion")) return null;
  if (
    request.headers.get("upgrade")?.toLowerCase() === "websocket" &&
    request.headers.get("origin") !== new URL(env.APP_ORIGIN).origin
  ) {
    return null;
  }

  return {
    email,
    uid: `dev:${await sha256Hex(email)}`,
    name: null,
    source: "dev",
  };
}
