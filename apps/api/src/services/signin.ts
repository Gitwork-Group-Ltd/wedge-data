/**
 * Sign-in for assistants (OAuth 2.1 with PKCE, the way the MCP specification asks for it).
 * The person signs in through Cloudflare Access as usual, sees which app is asking, and allows it.
 * An app can only ever get read access: golf data anyone signed in can see, and notes if they agree.
 */
import type { SqlDb } from "../lib/db.js";
import { badRequest } from "../lib/errors.js";
import { newToken, nowIso, sha256Hex, uuidv7 } from "../lib/ids.js";
import { AuditRepo } from "../repo/audit.js";
import { UsersRepo } from "../repo/users.js";

const CODE_SECONDS = 120;
const KEY_HOURS = 8;
const GRANT_DAYS = 90;
const MAX_UNUSED_APPS = 200;
const later = (ms: number) => new Date(Date.now() + ms).toISOString();
const day = 86_400_000;

/** Answers in the shape OAuth clients expect. */
export class SignInError extends Error {
  constructor(public readonly code: string, message: string) { super(message); }
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** Web apps over https, programs on the person's own machine, and apps with their own link type. */
export function okRedirect(raw: string): boolean {
  if (raw.length > 500) return false;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.hash || raw.includes("#") || u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  if (u.protocol === "http:") return LOOPBACK.has(u.hostname);
  // Private link types need a dot or a hyphen, or to be one of the editors we know, so javascript: and data: never pass.
  return /^(cursor|vscode|vscode-insiders|windsurf|zed|claude):$/.test(u.protocol) || /^[a-z][a-z0-9+-]*(\.[a-z0-9+-]+)+:$/.test(u.protocol);
}

/** The address has to be one the app registered. Programs on a person's own machine may pick any port (RFC 8252). */
export function sameRedirect(registered: string, asked: string): boolean {
  if (registered === asked) return true;
  try {
    const [a, b] = [new URL(registered), new URL(asked)];
    return a.protocol === "http:" && LOOPBACK.has(a.hostname) && a.hostname === b.hostname && b.protocol === "http:" && a.pathname === b.pathname && a.search === b.search && okRedirect(asked);
  } catch { return false; }
}

export async function register(db: SqlDb, b: Record<string, unknown>) {
  const uris = b.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every((u) => typeof u === "string" && okRedirect(u))) throw new SignInError("invalid_redirect_uri", "redirect_uris must be https addresses, or on the person's own machine");
  // Anyone can call this, so what nobody has allowed is cleared out: after a day, or once newer ones push it out.
  await db.batch([
    { sql: "DELETE FROM signin_codes WHERE expires_at < ?", params: [nowIso()] },
    { sql: "DELETE FROM signin_apps WHERE created_at < ? AND id NOT IN (SELECT app_id FROM signin_grants) AND id NOT IN (SELECT app_id FROM signin_codes)", params: [later(-day)] },
    { sql: "DELETE FROM signin_apps WHERE id IN (SELECT id FROM signin_apps WHERE id NOT IN (SELECT app_id FROM signin_grants) AND id NOT IN (SELECT app_id FROM signin_codes) ORDER BY created_at DESC, id DESC LIMIT -1 OFFSET ?)", params: [MAX_UNUSED_APPS - 1] },
  ]);
  // eslint-disable-next-line no-control-regex
  const name = (typeof b.client_name === "string" ? b.client_name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim().slice(0, 60) : "") || "An assistant";
  const id = uuidv7();
  await db.run("INSERT INTO signin_apps (id, name, redirect_uris, created_at) VALUES (?, ?, ?, ?)", [id, name, JSON.stringify(uris), nowIso()]);
  return { client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: uris, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" };
}

/** What an app may ask for. Only these are ever read, checked or shown. */
export const ASKED = ["response_type", "client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method", "scope", "resource"];

interface Asked { app: { id: string; name: string }; redirect: string; challenge: string; state: string | null }

/** Checks a request before anyone is shown it. Nothing is ever sent to an address that wasn't registered. */
export async function checkRequest(db: SqlDb, p: Record<string, unknown>, origin: string): Promise<Asked> {
  const s = (k: string) => (typeof p[k] === "string" && (p[k] as string).length <= 2000 ? (p[k] as string) : "");
  const app = await db.first<{ id: string; name: string; redirect_uris: string }>("SELECT id, name, redirect_uris FROM signin_apps WHERE id = ?", [s("client_id")]);
  if (!app) throw badRequest("unknown_app", "The hub doesn't know this app. Remove it there and add it again.");
  const redirect = s("redirect_uri");
  if (!(JSON.parse(app.redirect_uris) as string[]).some((u) => sameRedirect(u, redirect))) throw badRequest("wrong_address", "This request wants to return somewhere the app didn't register, so it was stopped.");
  if (s("response_type") !== "code" || s("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(s("code_challenge"))) throw badRequest("unsupported", "This app doesn't sign in the way the hub needs.");
  if (s("resource") && s("resource").replace(/\/$/, "") !== `${origin}/mcp` && s("resource").replace(/\/$/, "") !== origin) throw badRequest("wrong_address", "This request is for a different service.");
  return { app: { id: app.id, name: app.name }, redirect, challenge: s("code_challenge"), state: s("state") || null };
}

/** Where to send the person back to, with the answer. */
export async function answer(db: SqlDb, a: Asked, by: { email: string }, allow: boolean, notes: boolean, origin: string): Promise<string> {
  const to = new URL(a.redirect);
  if (a.state) to.searchParams.set("state", a.state);
  to.searchParams.set("iss", origin);
  if (!allow) { to.searchParams.set("error", "access_denied"); return to.href; }
  const code = newToken();
  await db.run("INSERT INTO signin_codes (code_hash, app_id, email, redirect_uri, challenge, notes, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [await sha256Hex(code), a.app.id, by.email, a.redirect, a.challenge, notes ? 1 : 0, later(CODE_SECONDS * 1000)]);
  await new AuditRepo(db).log(by.email, "assistant.allowed", "signin_app", a.app.id, { name: a.app.name, notes });
  to.searchParams.set("code", code);
  return to.href;
}

const b64url = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const given = (key: string, refresh: string) => ({ access_token: key, token_type: "Bearer", expires_in: KEY_HOURS * 3600, refresh_token: refresh, scope: "read" });
const refused = (why: string) => new SignInError("invalid_grant", why);

export async function exchange(db: SqlDb, f: Record<string, string>) {
  const app = f.client_id ?? "";
  if (f.grant_type === "authorization_code") {
    // Taken out as it's read, so a code works once however many ask at the same moment.
    const c = await db.first<{ app_id: string; email: string; redirect_uri: string; challenge: string; notes: number; expires_at: string }>("DELETE FROM signin_codes WHERE code_hash = ? RETURNING app_id, email, redirect_uri, challenge, notes, expires_at", [await sha256Hex(f.code ?? "")]);
    if (!c || c.app_id !== app || c.redirect_uri !== f.redirect_uri || Date.parse(c.expires_at) <= Date.now()) throw refused("That code is wrong, used or out of date");
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(f.code_verifier ?? "") || b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(f.code_verifier))) !== c.challenge) throw refused("The code_verifier doesn't match");
    if (!(await new UsersRepo(db).get(c.email))?.active) throw refused("That person no longer has access");
    const [key, refresh, id, now] = [newToken(), newToken(), uuidv7(), nowIso()];
    const { name } = (await db.first<{ name: string }>("SELECT name FROM signin_apps WHERE id = ?", [app]))!;
    await db.batch([
      { sql: "INSERT INTO api_tokens (id, name, token_hash, scope, created_by, created_at, expires_at, notes, platform) VALUES (?, ?, ?, 'read_api', ?, ?, ?, ?, 'assistants')", params: [id, `${name}, for ${c.email.split("@")[0]}`, await sha256Hex(key), c.email, now, later(KEY_HOURS * 3_600_000), c.notes] },
      { sql: "INSERT INTO signin_grants (token_id, app_id, email, refresh_hash, renewed_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)", params: [id, app, c.email, await sha256Hex(refresh), now, later(GRANT_DAYS * day)] },
    ]);
    return given(key, refresh);
  }
  if (f.grant_type === "refresh_token") {
    const hash = await sha256Hex(f.refresh_token ?? "");
    const g = await db.first<{ token_id: string; app_id: string; refresh_hash: string; renewed_at: string; expires_at: string; revoked_at: string | null; active: number | null }>(
      "SELECT g.token_id, g.app_id, g.refresh_hash, g.renewed_at, g.expires_at, t.revoked_at, u.active FROM signin_grants g JOIN api_tokens t ON t.id = g.token_id LEFT JOIN users u ON u.email = g.email WHERE g.refresh_hash = ?1 OR g.old_hash = ?1", [hash]);
    if (!g || g.app_id !== app || g.revoked_at || !g.active || Date.parse(g.expires_at) <= Date.now()) throw refused("Sign in again");
    if (g.refresh_hash !== hash) {
      // An old one coming back means two parties hold it. A minute's grace covers an app asking twice at once.
      if (Date.now() - Date.parse(g.renewed_at) > 60_000) await db.run("UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL", [nowIso(), g.token_id]);
      throw refused("Sign in again");
    }
    const [key, refresh, now] = [newToken(), newToken(), nowIso()];
    const { changes } = await db.run("UPDATE signin_grants SET refresh_hash = ?, old_hash = refresh_hash, renewed_at = ?, expires_at = ? WHERE token_id = ? AND refresh_hash = ?", [await sha256Hex(refresh), now, later(GRANT_DAYS * day), g.token_id, hash]);
    if (!changes) throw refused("Sign in again");
    await db.run("UPDATE api_tokens SET token_hash = ?, expires_at = ? WHERE id = ? AND revoked_at IS NULL", [await sha256Hex(key), later(KEY_HOURS * 3_600_000), g.token_id]);
    return given(key, refresh);
  }
  throw new SignInError("unsupported_grant_type", "Use authorization_code or refresh_token");
}
