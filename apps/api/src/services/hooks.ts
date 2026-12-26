/**
 * Tells other platforms when something is published. Messages say what changed and where to read it,
 * never the values, so the reader's own key and the source's terms still decide what they get.
 * Signed the way standardwebhooks.com describes, so most platforms can check them out of the box.
 */
import type { Env } from "../env.js";
import type { SqlDb } from "../lib/db.js";
import { conflict, notFound } from "../lib/errors.js";
import { nowIso, uuidv7 } from "../lib/ids.js";
import { problem } from "../lib/problems.js";
import { isProduction } from "../env.js";

export interface HookRow {
  id: string; name: string; url: string; style: "events" | "slack"; roots: string; enabled: 0 | 1; key_version: number; cursor: string; failures: number;
  next_try_at: string | null; last_at: string | null; last_ok: 0 | 1 | null; last_detail: string | null; sent: number; created_by: string; created_at: string; updated_at: string;
}
const BATCH = 100;
/** A platform that's down is tried again after 15 minutes, then half an hour, up to a day. */
const backoff = (failures: number) => new Date(Date.now() + Math.min(15 * 2 ** (failures - 1), 1440) * 60_000 - 60_000).toISOString();
const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));
export const hmac = async (key: Uint8Array | string, text: string) => crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", (typeof key === "string" ? new TextEncoder().encode(key) : key) as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), new TextEncoder().encode(text));

/** Worked out from the Worker's own secret, so no signing key is ever stored. */
export async function signingKey(env: Env, hook: Pick<HookRow, "id" | "key_version">): Promise<string> {
  if (!env.WEBHOOK_KEY || env.WEBHOOK_KEY.length < 32) throw conflict("not_set_up", "The Worker secret WEBHOOK_KEY isn't set, so messages can't be signed yet");
  return `whsec_${b64(await hmac(env.WEBHOOK_KEY, `${hook.id}:${hook.key_version}`))}`;
}

export async function sign(secret: string, id: string, at: number, body: string): Promise<string> {
  return `v1,${b64(await hmac(Uint8Array.from(atob(secret.slice(6)), (c) => c.charCodeAt(0)), `${id}.${at}.${body}`))}`;
}

export async function getHook(db: SqlDb, id: string): Promise<HookRow> {
  const h = await db.first<HookRow>("SELECT * FROM hooks WHERE id = ?", [id]);
  if (!h) throw notFound("Not found");
  return h;
}

/** Webhook addresses often hold a password in the path, so only the site is ever shown. */
export const shown = (h: HookRow) => { const { url, roots, cursor: _c, ...rest } = h; return { ...rest, site: new URL(url).host, roots: JSON.parse(roots) as string[] }; };

interface Change { id: string; root_type: string; root_id: string; version: number; published_at: string; change: string; name: string | null }
const PATH: Record<string, string> = { venue: "venues", course: "courses", equipment: "equipment" };

async function post(url: string, headers: Record<string, string>, body: string): Promise<{ ok: boolean; detail: string }> {
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "user-agent": "golf-data-hub", ...headers }, body, redirect: "manual", signal: AbortSignal.timeout(10_000) });
    await r.body?.cancel();
    return r.ok ? { ok: true, detail: `Accepted (${r.status})` } : { ok: false, detail: r.status >= 300 && r.status < 400 ? `Redirects elsewhere (${r.status}). Use the final address.` : `Refused (${r.status})` };
  } catch (e) {
    return { ok: false, detail: e instanceof Error && e.name === "TimeoutError" ? "No answer within 10 seconds" : "Couldn't connect" };
  }
}

async function send(env: Env, h: HookRow, type: string, data: object[], text: string) {
  const id = `msg_${uuidv7()}`, at = Math.floor(Date.now() / 1000);
  const body = JSON.stringify(h.style === "slack" ? { text } : { type, timestamp: new Date(at * 1000).toISOString(), data });
  const headers: Record<string, string> = h.style === "slack" ? {} : { "webhook-id": id, "webhook-timestamp": String(at), "webhook-signature": await sign(await signingKey(env, h), id, at, body) };
  return post(h.url, headers, body);
}

/** Sends a harmless message so the other end can be checked. */
export async function testHook(env: Env, db: SqlDb, h: HookRow) {
  const r = await send(env, h, "test", [], "Test message from the Golf Data Hub. The connection works.");
  await db.run("UPDATE hooks SET last_at = ?, last_ok = ?, last_detail = ? WHERE id = ?", [nowIso(), r.ok ? 1 : 0, `Test: ${r.detail}`, h.id]);
  return r;
}

/** The newest publication a new hook starts after, so it isn't sent the whole back catalogue. */
export const latest = async (db: SqlDb) => (await db.first<{ id: string | null }>("SELECT MAX(id) AS id FROM publications"))?.id ?? "";

/** Half a minute's grace, so something published at the same moment can't slip behind the cursor. */
const settled = (env: Env) => new Date(Date.now() - Number(env.HOOK_GRACE_MS ?? 30_000)).toISOString();

export async function deliver(env: Env, db: SqlDb, h: HookRow, origin: string): Promise<{ sent: number; ok: boolean; detail: string; more: boolean }> {
  const rows = await db.all<Change>(
    `SELECT p.id, p.root_type, p.root_id, p.version, p.published_at, CASE WHEN p.rollback_of IS NULL THEN 'published' ELSE 'rolled_back' END AS change, json_extract(p.snapshot_json, '$.fields.name.value') AS name
     FROM publications p WHERE p.id > ? AND p.published_at <= ? AND p.root_type IN (SELECT value FROM json_each(?)) ${isProduction(env) ? "AND p.is_fixture = 0" : ""} ORDER BY p.id LIMIT ${BATCH}`,
    [h.cursor, settled(env), h.roots],
  );
  if (!rows.length) return { sent: 0, ok: true, detail: "Nothing to send", more: false };
  const counts = [["venue", "venue", "venues"], ["course", "course", "courses"], ["equipment", "club model", "club models"]].flatMap(([k, one, many]) => { const n = rows.filter((r) => r.root_type === k).length; return n ? [`${n} ${n === 1 ? one : many}`] : []; }).join(" and ");
  const names = rows.slice(0, 5).map((r) => r.name).filter(Boolean).join(", ");
  const r = await send(env, h, "published", rows.map((x) => ({ id: x.id, change: x.change, type: x.root_type, wedge_id: x.root_id, name: x.name, version: x.version, published_at: x.published_at, url: `${origin}/v1/${PATH[x.root_type]}/${x.root_id}` })),
    `Golf Data Hub: ${counts} published${names ? `, including ${names.replace(/[<>&]/g, "")}` : ""}.`);
  const now = nowIso();
  if (r.ok) await db.run("UPDATE hooks SET cursor = ?, sent = sent + ?, failures = 0, next_try_at = NULL, last_at = ?, last_ok = 1, last_detail = ? WHERE id = ? AND cursor = ?", [rows.at(-1)!.id, rows.length, now, `${rows.length} sent. ${r.detail}`, h.id, h.cursor]);
  else await db.run("UPDATE hooks SET failures = failures + 1, next_try_at = ?, last_at = ?, last_ok = 0, last_detail = ? WHERE id = ?", [backoff(h.failures + 1), now, `${r.detail}. It will be sent again.`, h.id]);
  return { sent: r.ok ? rows.length : 0, ok: r.ok, detail: r.detail, more: r.ok && rows.length === BATCH };
}

/** Called by the timer. */
export async function deliverDue(env: Env, db: SqlDb): Promise<string | null> {
  if (!env.PUBLIC_ORIGIN) return null;
  // Only those with something waiting, so quiet ones never hold up the rest.
  const due = await db.all<HookRow>(
    `SELECT * FROM hooks h WHERE enabled = 1 AND (next_try_at IS NULL OR next_try_at <= ?)
       AND EXISTS (SELECT 1 FROM publications p WHERE p.id > h.cursor AND p.published_at <= ? AND p.root_type IN (SELECT value FROM json_each(h.roots)) ${isProduction(env) ? "AND p.is_fixture = 0" : ""})
     ORDER BY last_at IS NOT NULL, last_at LIMIT 5`, [nowIso(), settled(env)]);
  let sent = 0;
  for (const h of due) {
    try { sent += (await deliver(env, db, h, env.PUBLIC_ORIGIN)).sent; } catch (e) { await db.run("UPDATE hooks SET last_ok = 0, last_at = ?, last_detail = ? WHERE id = ?", [nowIso(), e instanceof Error ? e.message.slice(0, 200) : "Failed", h.id]); problem("hooks", `Couldn't send to ${h.name}`, e); }
  }
  return sent ? `Sent ${sent} ${sent === 1 ? "change" : "changes"}` : null;
}
