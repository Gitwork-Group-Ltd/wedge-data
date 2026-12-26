import type { MiddlewareHandler } from "hono";
import { roleAtLeast, type Role, type TokenScope } from "@hub/schema";
import type { AppBindings } from "../env.js";
import { forbidden, HttpError, unauthorised } from "../lib/errors.js";
import { D1Adapter } from "../lib/db.js";
import { verifyAccessJwt } from "./access.js";
import { UsersRepo } from "../repo/users.js";
import { TokensRepo } from "../repo/tokens.js";

/**
 * People only. Machine tokens are never accepted here, whatever their scope,
 * so no token can approve, publish, roll back or edit sources.
 */
export function requireUser(minRole: Role): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    if (c.req.header("authorization")) {
      throw forbidden("Admin routes accept Cloudflare Access sign-in only, not tokens");
    }
    const jwt = c.req.header("cf-access-jwt-assertion");
    if (!jwt) throw unauthorised();
    const { email } = await verifyAccessJwt(jwt, c.env);
    const users = new UsersRepo(new D1Adapter(c.env.CORE_DB));
    const user = await users.resolve(email, c.env.BOOTSTRAP_ADMIN_EMAIL);
    if (!user || !user.active) throw forbidden("Your account has no access to this hub");
    if (!roleAtLeast(user.role, minRole)) throw forbidden(`This needs the ${minRole} role`);
    // Access signs in with a cookie, so a hostile page could post here on a reviewer's behalf.
    // Browsers can't send JSON cross-site without a preflight, which this API never allows.
    if (!["GET", "HEAD"].includes(c.req.method)) {
      const site = c.req.header("sec-fetch-site");
      if (site && site !== "same-origin") throw forbidden("Cross-site requests are refused");
      if (c.req.method !== "DELETE" && !/^application\/json\b/i.test(c.req.header("content-type") ?? "")) throw forbidden("Send JSON with content-type application/json");
    }
    c.set("actor", { kind: "user", email, role: user.role });
    await next();
  };
}

/** Machine clients: Bearer token with one of the allowed scopes. */
export function requireToken(scopes: TokenScope[]): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    const header = c.req.header("authorization") ?? "";
    const m = /^Bearer\s+(\S+)$/i.exec(header);
    const raw = m?.[1] ?? c.req.header("x-api-key");
    if (!raw) throw unauthorised("API token required");
    const tokens = new TokensRepo(new D1Adapter(c.env.CORE_DB));
    const tok = await tokens.verify(raw);
    if (!tok) throw unauthorised("API token is invalid, expired or revoked");
    if (tok.integration_id && !tok.integration_enabled) throw forbidden("This integration is switched off");
    if (!scopes.includes(tok.scope)) throw forbidden(`This token's scope (${tok.scope}) cannot use this route`);
    if (c.env.KEY_LIMIT && tok.scope === "read_api" && !(await c.env.KEY_LIMIT.limit({ key: tok.id })).success) {
      c.header("Retry-After", "60");
      throw new HttpError(429, "too_many", "This key has made more than 60 requests in a minute. Wait a minute, then carry on from the same cursor.");
    }
    c.set("actor", { kind: "token", id: tok.id, scope: tok.scope, name: tok.name, sourceId: tok.source_id, integrationId: tok.integration_id, notes: tok.notes === 1, shelf: tok.shelf });
    await next();
  };
}
