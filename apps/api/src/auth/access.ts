/**
 * Cloudflare Access JWT verification in the Worker.
 * Checks signature against the team JWKS, issuer = team domain, audience = application AUD tag.
 * ACCESS_JWKS_OVERRIDE lets local development and tests use a local key; it is refused in production.
 */
import { createLocalJWKSet, createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { isProduction, type Env } from "../env.js";
import { HttpError, unauthorised } from "../lib/errors.js";

const remoteSets = new Map<string, JWTVerifyGetKey>();

function keySet(env: Env): JWTVerifyGetKey {
  if (env.ACCESS_JWKS_OVERRIDE) {
    if (isProduction(env)) {
      // Fail closed: a misconfigured production Worker must not trust a local key.
      throw new HttpError(500, "misconfigured", "Access key override is not allowed in production");
    }
    return createLocalJWKSet(JSON.parse(env.ACCESS_JWKS_OVERRIDE));
  }
  const url = `https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`;
  let set = remoteSets.get(url);
  if (!set) {
    set = createRemoteJWKSet(new URL(url));
    remoteSets.set(url, set);
  }
  return set;
}

export async function verifyAccessJwt(token: string, env: Env): Promise<{ email: string }> {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD || env.ACCESS_AUD.startsWith("replace-")) {
    throw new HttpError(500, "misconfigured", "Access is not configured");
  }
  let payload;
  try {
    ({ payload } = await jwtVerify(token, keySet(env), {
      issuer: `https://${env.ACCESS_TEAM_DOMAIN}`,
      audience: env.ACCESS_AUD,
      algorithms: ["RS256"],
    }));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw unauthorised("Access token is invalid or expired");
  }
  const email = typeof payload.email === "string" ? payload.email.toLowerCase() : null;
  // Service-token JWTs carry no email. People-only routes need one.
  if (!email) throw unauthorised("Access token has no user email");
  return { email };
}
