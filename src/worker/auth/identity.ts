import type { JWTVerifyGetKey } from "jose";
import { accessJwks, verifyAccessJwt } from "./access";
import { devIdentity, type DevIdentityEnv } from "./dev-identity";
import type { Identity } from "./types";

export interface AuthEnv extends DevIdentityEnv {
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
}

export type AuthResult =
  | { ok: true; identity: Identity }
  | { ok: false; status: 401 | 500; code: string; message: string };

export const ACCESS_JWT_HEADER = "cf-access-jwt-assertion";

export async function authenticate(
  request: Request,
  env: AuthEnv,
  getKey?: JWTVerifyGetKey,
): Promise<AuthResult> {
  const token = request.headers.get(ACCESS_JWT_HEADER);

  if (token === null) {
    const dev = await devIdentity(request, env);
    return dev
      ? { ok: true, identity: dev }
      : {
          ok: false,
          status: 401,
          code: "unauthenticated",
          message: "Sign in through Cloudflare Access",
        };
  }

  if (env.ACCESS_TEAM_DOMAIN === "" || env.ACCESS_AUD === "") {
    return {
      ok: false,
      status: 500,
      code: "auth_not_configured",
      message: "ACCESS_TEAM_DOMAIN and ACCESS_AUD must be set",
    };
  }

  try {
    const config = { teamDomain: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD };
    const identity = await verifyAccessJwt(
      token,
      config,
      getKey ?? accessJwks(config.teamDomain),
    );
    return { ok: true, identity };
  } catch {
    return {
      ok: false,
      status: 401,
      code: "invalid_token",
      message: "Access token is invalid or expired",
    };
  }
}
