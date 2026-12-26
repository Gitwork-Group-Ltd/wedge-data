/**
 * Requests to outside sites. GET only, public https hosts only,
 * spaced out per site, robots.txt respected for pages and feeds, size and time capped.
 */
import type { Env } from "../env.js";
import type { SqlDb } from "../lib/db.js";
import { badRequest } from "../lib/errors.js";
import { nowIso } from "../lib/ids.js";
import { robotsAllows, sameSite } from "../lib/page.js";
import type { IntegrationRow } from "../repo/integrations.js";

const MAX_BYTES = 768 * 1024;
const MAX_PDF = 3 * 1024 * 1024, MAX_PICTURE = 1.5 * 1024 * 1024;
const AGENT = "golf-data-hub";

/** Public HTTPS hosts only: no IP addresses, internal names, odd ports or credentials in the URL. */
export function checkUrl(raw: string, nextPage = false): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw badRequest("invalid_field", "url is not a valid address");
  }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:") throw badRequest("invalid_field", "url must start with https://");
  if (u.username || u.password) throw badRequest("invalid_field", "Don't put credentials in the url. Use a named secret.");
  if (u.port) throw badRequest("invalid_field", "url must use the standard https port");
  if (!host.includes(".") || host.startsWith("[") || /^[\d.]+$/.test(host) || /(^|\.)(localhost|local|internal|lan|home|arpa)\.?$/.test(host)) {
    throw badRequest("invalid_field", "url must be a public web address");
  }
  // A next page often comes with a page_token. The site made that one up itself, and it only goes back to the site.
  if (!nextPage) for (const k of u.searchParams.keys()) {
    if (/key|token|secret|password|signature/i.test(k)) throw badRequest("invalid_field", `"${k}" in the url looks like a credential. Use a named secret.`);
  }
  u.hash = "";
  return u.toString();
}

export function secretFor(env: Env, name: string | null): string | null {
  if (!name || !/^INTEGRATION_[A-Z0-9_]+$/.test(name)) return null;
  const v = (env as unknown as Record<string, unknown>)[name];
  return typeof v === "string" && v ? v : null;
}

export type Fetched =
  | { ok: true; url: string; status: number; type: string; text: string; cut: boolean; pdf?: ArrayBuffer; picture?: ArrayBuffer }
  /** wait: the site was visited a moment ago. Try later; nothing is wrong. */
  | { ok: false; wait?: boolean; detail: string };

const siteOf = (url: string) => new URL(url).hostname.toLowerCase();

/** Books a slot for this site. Atomic, so two runs can't both take it. */
async function takeTurn(env: Env, db: SqlDb, host: string): Promise<boolean> {
  const gap = Number(env.SITE_GAP_MS ?? 5000);
  const { changes } = await db.run(
    `INSERT INTO site_visits (host, last_at) VALUES (?, ?) ON CONFLICT(host) DO UPDATE SET last_at = excluded.last_at WHERE site_visits.last_at <= ?`,
    [host, nowIso(), new Date(Date.now() - gap).toISOString()],
  );
  return changes > 0;
}

export async function get(url: string, headers: Record<string, string>): Promise<Response | string> {
  try {
    return await fetch(url, { headers: { "user-agent": AGENT, ...headers }, redirect: "manual", signal: AbortSignal.timeout(8_000) });
  } catch (e) {
    return e instanceof Error && e.name === "TimeoutError" ? "No answer within 8 seconds" : "Couldn't connect";
  }
}

/** Older sites, Japanese ones above all, aren't in UTF-8. They say so in a header or at the top of the page. */
export function decoderFor(type: string, start: Uint8Array): TextDecoder {
  const said = /charset\s*=\s*["']?([\w-]{2,20})/i;
  const name = said.exec(type)?.[1] ?? said.exec(new TextDecoder("latin1").decode(start.subarray(0, 2048)))?.[1];
  try { return new TextDecoder(name ?? "utf-8"); } catch { return new TextDecoder(); }
}

async function readCapped(res: Response, max: number): Promise<{ text: string; cut: boolean }> {
  if (!res.body) return { text: "", cut: false };
  const reader = res.body.getReader();
  let decoder: TextDecoder | null = null;
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return { text: text + (decoder?.decode() ?? ""), cut: false };
    size += value.byteLength;
    decoder ??= decoderFor(res.headers.get("content-type") ?? "", value);
    text += decoder.decode(value, { stream: true });
    if (size > max) {
      await reader.cancel();
      return { text, cut: true };
    }
  }
}

async function readBytes(res: Response, max: number): Promise<ArrayBuffer | null> {
  if (Number(res.headers.get("content-length") ?? 0) > max || !res.body) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new Blob(parts).arrayBuffer();
    if ((size += value.byteLength) > max) { await reader.cancel(); return null; }
    parts.push(value);
  }
}

/** A site that has no robots.txt allows us. One whose robots.txt fails to load does not (RFC 9309). */
async function robotsFor(db: SqlDb, url: string): Promise<{ robots: string } | { why: string }> {
  const host = siteOf(url);
  const row = await db.first<{ robots: string | null; robots_at: string | null }>("SELECT robots, robots_at FROM site_visits WHERE host = ?", [host]);
  if (row?.robots_at && row.robots !== null && Date.now() - Date.parse(row.robots_at) < 86_400_000) return { robots: row.robots };
  let at = `https://${host}/robots.txt`;
  let res = await get(at, {});
  for (let hop = 0; hop < 3 && typeof res !== "string" && res.status >= 300 && res.status < 400; hop++) {
    try {
      at = checkUrl(new URL(res.headers.get("location") ?? "", at).href);
    } catch {
      return { why: "it points to an address we can't use" };
    }
    if (!sameSite(at, url)) return { why: "the site has moved to another address" };
    res = await get(at, {});
  }
  if (typeof res === "string") return { why: res === "Couldn't connect" ? "the site has no working secure address" : "the site didn't answer in time" };
  if (res.status >= 500) return { why: `the site had a fault (${res.status})` };
  if (res.status >= 300 && res.status < 400) return { why: "it kept redirecting" };
  const robots = res.ok ? (await readCapped(res, 100_000)).text.slice(0, 100_000) : "";
  await db.run("UPDATE site_visits SET robots = ?, robots_at = ? WHERE host = ?", [robots, nowIso(), host]);
  return { robots };
}

export async function fetchFor(env: Env, db: SqlDb, i: IntegrationRow, target: string, o: { nextPage?: boolean; pdf?: boolean; picture?: boolean } = {}): Promise<Fetched> {
  const nextPage = o.nextPage ?? false;
  let url = checkUrl(target, nextPage);
  if (nextPage && siteOf(url) !== siteOf(i.url!)) return { ok: false, detail: "That address is on a different host" };
  const headers: Record<string, string> = { accept: i.kind === "api" ? "application/json, application/geo+json, text/csv;q=0.9, */*;q=0.5" : i.kind === "rss" ? "application/rss+xml, application/atom+xml, application/xml, text/html" : o.picture ? "image/jpeg, image/png, image/webp" : "text/html" };
  const crawl = i.kind !== "api";
  if (i.auth_type !== "none") {
    const secret = secretFor(env, i.secret_name);
    if (!secret) return { ok: false, detail: `The secret ${i.secret_name} isn't set on the Worker` };
    // A credential only ever goes to the host it was set up for.
    if (siteOf(url) !== siteOf(i.url!)) return { ok: false, detail: "That address is on a different host" };
    if (i.auth_type === "bearer") headers.authorization = `Bearer ${secret}`;
    else headers[i.auth_header!] = secret;
  }
  if (!(await takeTurn(env, db, siteOf(url)))) return { ok: false, wait: true, detail: "This site was visited a moment ago. Try again in a few seconds." };

  for (let hop = 0; ; hop++) {
    if (crawl) {
      const rules = await robotsFor(db, url);
      if ("why" in rules) return { ok: false, detail: `Couldn't read the site's robots.txt, so it was left alone: ${rules.why}` };
      const { robots } = rules;
      if (!robotsAllows(robots, url, AGENT)) return { ok: false, detail: "The site's robots.txt asks us not to read this page" };
    }
    const res = await get(url, headers);
    if (typeof res === "string") return { ok: false, detail: res };
    if (res.status >= 300 && res.status < 400) {
      // Pages often move to www or a new path. Follow within the same site only, never with an API key.
      const to = res.headers.get("location");
      if (!crawl || !to || hop >= 2) return { ok: false, detail: `Redirects elsewhere (${res.status}). Use the final address.` };
      let next: string;
      try {
        next = checkUrl(new URL(to, url).href);
      } catch {
        return { ok: false, detail: "Redirects to an address we can't use" };
      }
      if (!sameSite(next, target)) return { ok: false, detail: `Redirects to another site, ${siteOf(next)}` };
      url = next;
      await db.run("INSERT INTO site_visits (host, last_at) VALUES (?, ?) ON CONFLICT(host) DO UPDATE SET last_at = excluded.last_at", [siteOf(url), nowIso()]);
      continue;
    }
    if (res.status === 401 || res.status === 403) return { ok: false, detail: `Refused (${res.status}).${crawl ? "" : " Check the credential."}` };
    if (!res.ok) return { ok: false, detail: `Answered with an error (${res.status})` };
    const type = (res.headers.get("content-type") ?? "").toLowerCase();
    if (o.pdf && crawl && type.startsWith("application/pdf")) {
      const pdf = await readBytes(res, MAX_PDF).catch(() => null);
      return pdf ? { ok: true, url, status: res.status, type, text: "", cut: false, pdf } : { ok: false, detail: "That PDF is too big to read" };
    }
    if (o.picture && crawl && /^image\/(jpeg|png|webp)\b/.test(type)) {
      const picture = await readBytes(res, MAX_PICTURE).catch(() => null);
      return picture ? { ok: true, url, status: res.status, type: type.split(";")[0]!, text: "", cut: false, picture } : { ok: false, detail: "That picture is too big to read" };
    }
    if (/pdf|image|video|audio|zip|octet-stream/.test(type)) return { ok: false, detail: `That's a ${type.split(";")[0]} file. Only text can be read so far.` };
    try {
      const { text, cut } = await readCapped(res, MAX_BYTES);
      return { ok: true, url, status: res.status, type, text, cut };
    } catch {
      return { ok: false, detail: "The connection dropped part-way" };
    }
  }
}
