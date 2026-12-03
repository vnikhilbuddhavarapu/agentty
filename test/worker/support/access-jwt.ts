import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JWTPayload,
  type JWTVerifyGetKey,
} from "jose";

export const TEAM_DOMAIN = "https://team.cloudflareaccess.com";
export const AUD = "test-aud";

export interface SignOptions {
  issuer?: string;
  audience?: string;
  expiresIn?: string | number;
  notBefore?: string | number;
}

export interface AccessSigner {
  getKey: JWTVerifyGetKey;
  sign(claims?: JWTPayload, options?: SignOptions): Promise<string>;
}

/** Signs Access-style RS256 tokens and exposes the matching JWKS. */
export async function createAccessSigner(): Promise<AccessSigner> {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  const getKey = createLocalJWKSet({ keys: [jwk] });

  return {
    getKey,
    async sign(claims = {}, options = {}) {
      const jwt = new SignJWT({
        email: "ada@example.com",
        sub: "sub-ada",
        ...claims,
      })
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setIssuedAt()
        .setIssuer(options.issuer ?? TEAM_DOMAIN)
        .setAudience(options.audience ?? AUD)
        .setExpirationTime(options.expiresIn ?? "5m");
      if (options.notBefore !== undefined) {
        jwt.setNotBefore(options.notBefore);
      }
      return jwt.sign(privateKey);
    },
  };
}
