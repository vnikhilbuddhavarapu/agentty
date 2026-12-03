import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { Identity } from "./types";

export interface AccessConfig {
  /** e.g. https://<team>.cloudflareaccess.com */
  teamDomain: string;
  aud: string;
}

const jwksByTeam = new Map<string, JWTVerifyGetKey>();

/** Remote JWKS for the team, cached per isolate; jose handles key rotation. */
export function accessJwks(teamDomain: string): JWTVerifyGetKey {
  let jwks = jwksByTeam.get(teamDomain);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", teamDomain));
    jwksByTeam.set(teamDomain, jwks);
  }
  return jwks;
}

export async function verifyAccessJwt(
  token: string,
  config: AccessConfig,
  getKey: JWTVerifyGetKey,
): Promise<Identity> {
  const { payload } = await jwtVerify(token, getKey, {
    issuer: config.teamDomain,
    audience: config.aud,
    algorithms: ["RS256"],
  });

  const { sub, email, name } = payload;
  if (typeof sub !== "string" || sub === "") {
    throw new Error("Access token has no subject");
  }
  if (typeof email !== "string" || email === "") {
    throw new Error("Access token has no email");
  }

  return {
    email,
    uid: sub,
    name: typeof name === "string" && name !== "" ? name : null,
    source: "access",
  };
}
