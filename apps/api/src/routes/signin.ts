/** The public half of assistant sign-in: where to go, how to register, and swapping a code for a key. */
import { Hono, type Context } from "hono";
import type { AppBindings } from "../env.js";
import { jsonBody } from "../lib/body.js";
import { D1Adapter } from "../lib/db.js";
import { HttpError } from "../lib/errors.js";
import { ASKED, exchange, register, SignInError } from "../services/signin.js";

/** The hub's own address. Set in production, so a forged Host header can't change where people are sent. */
export const originOf = (c: Context<AppBindings>) => c.env.PUBLIC_ORIGIN || new URL(c.req.url).origin;

export const signin = new Hono<AppBindings>();
const resource = (c: Context<AppBindings>) => { const at = originOf(c); return c.json({ resource: `${at}/mcp`, authorization_servers: [at], bearer_methods_supported: ["header"], scopes_supported: ["read"], resource_name: "Wedge Data Hub" }); };
signin.get("/.well-known/oauth-protected-resource", resource);
signin.get("/.well-known/oauth-protected-resource/mcp", resource);
signin.get("/.well-known/oauth-authorization-server", (c) => {
  const at = originOf(c);
  return c.json({
    issuer: at, authorization_endpoint: `${at}/admin/authorize`, token_endpoint: `${at}/oauth/token`, registration_endpoint: `${at}/oauth/register`,
    response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], scopes_supported: ["read"], authorization_response_iss_parameter_supported: true,
  });
});

/** Under /admin, so Cloudflare Access signs the person in first. The app then asks them. */
signin.get("/admin/authorize", (c) => {
  const asked = new URL(c.req.url).searchParams;
  // Saying something twice is how a request shows one app and means another.
  if (ASKED.some((k) => asked.getAll(k).length > 1)) throw new HttpError(400, "unsupported", "This sign-in request says the same thing twice, so it was stopped.");
  return c.redirect(`/admin/#/allow/${encodeURIComponent(new URLSearchParams(ASKED.flatMap((k) => (asked.has(k) ? [[k, asked.get(k)!] as [string, string]] : []))).toString())}`, 302);
});

const answered = async (c: Context<AppBindings>, status: 200 | 201, work: () => Promise<object>) => {
  c.header("cache-control", "no-store");
  try { return c.json(await work(), status); } catch (e) {
    if (e instanceof SignInError) return c.json({ error: e.code, error_description: e.message }, 400);
    throw e;
  }
};
signin.post("/oauth/register", (c) => answered(c, 201, async () => {
  if (c.env.REGISTER_LIMIT && !(await c.env.REGISTER_LIMIT.limit({ key: c.req.header("cf-connecting-ip") ?? "" })).success) throw new HttpError(429, "too_many", "Too many at once. Try again in a minute.");
  return register(new D1Adapter(c.env.CORE_DB), await jsonBody(c, 10_000));
}));
signin.post("/oauth/token", (c) => answered(c, 200, async () => {
  const text = await c.req.text();
  if (text.length > 10_000 || !/^application\/x-www-form-urlencoded\b/i.test(c.req.header("content-type") ?? "")) throw new SignInError("invalid_request", "Send a form");
  return exchange(new D1Adapter(c.env.CORE_DB), Object.fromEntries(new URLSearchParams(text)));
}));
