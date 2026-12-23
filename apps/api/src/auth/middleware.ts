import type { MiddlewareHandler } from "hono";
import { roleAtLeast, type Role, type TokenScope } from "@hub/schema";
import type { AppBindings } from "../env.js";
import { forbidden, unauthorised } from "../lib/errors.js";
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
    if (!scopes.includes(tok.scope)) throw forbidden(`This token's scope (${tok.scope}) cannot use this route`);
    c.set("actor", { kind: "token", id: tok.id, scope: tok.scope, name: tok.name });
    await next();
  };
}
