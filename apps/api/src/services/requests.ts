/** Courses people asked for in Wedge's products, and whether we already have them. */
import { keyWords, nameScore, similarity } from "@hub/matching";
import { countryOf } from "@hub/schema";
import type { Env } from "../env.js";
import { D1Adapter, type SqlDb } from "../lib/db.js";
import { nowIso, sha256Hex } from "../lib/ids.js";
import { normaliseName } from "../lib/normalise.js";
import { allowed } from "./layered.js";

export type Found = "held" | "maybe" | "provider" | "none";
export interface Candidate { id: string; name: string; locality: string | null }

/** Only a name, a country and a count are ever kept. Something with an @, a link or a long number in it isn't a course name. */
export async function cleanRequest(r: { name?: unknown; country?: unknown; count?: unknown }) {
  const name = typeof r?.name === "string" ? r.name.replace(/\s+/g, " ").trim() : "";
  const n = normaliseName(name);
  const count = r?.count ?? 1;
  if (!n || name.length > 100 || /[@]|https?:|\d{7,}/.test(name) || !Number.isInteger(count) || (count as number) < 1) return null;
  const country = typeof r.country === "string" ? countryOf(r.country) : null;
  return { ref: await sha256Hex(`${n}|${country ?? ""}`), name, n, country, count: count as number };
}

/** The venue a request means. Sure only when one name stands out in a known country. Anything less is for a person. */
export function pickMatch(name: string, country: string | null, place: string | null, list: Candidate[]): { sure: boolean; id: string } | null {
  const seen = new Set<string>();
  const best = list.map((c) => ({ c, s: nameScore(name, c.name) })).filter((x) => x.s >= 0.72).sort((a, b) => b.s - a.s).filter((x) => !seen.has(x.c.id) && seen.add(x.c.id));
  if (!best.length) return null;
  const strong = best.filter((x) => x.s >= 0.9);
  const near = place ? strong.filter((x) => x.c.locality && normaliseName(place).includes(normaliseName(x.c.locality))) : [];
  const exact = strong.filter((x) => normaliseName(x.c.name) === normaliseName(name));
  const one = strong.length === 1 ? strong[0] : near.length === 1 ? near[0] : exact.length === 1 ? exact[0] : null;
  return { sure: !!one && country !== null, id: (one ?? best[0]!).c.id };
}

/** Checks a few new requests against everything we hold. Called by the timer when there's nothing to collect. */
export async function matchRequests(env: Env, db: SqlDb): Promise<number> {
  const rows = await db.all<{ id: string; requested_name: string; country_code: string | null }>("SELECT id, requested_name, country_code FROM course_requests WHERE looked_at IS NULL ORDER BY demand_count DESC LIMIT 10");
  if (!rows.length) return 0;
  // The longest word that says which venue it is finds the candidates. The names are then compared properly.
  const ask = JSON.stringify(rows.map((r) => [keyWords(r.requested_name).sort((a, b) => b.length - a.length)[0] ?? "", r.country_code]));
  const sql = (table: string, id: string, norm: string) => `SELECT j.key AS row, v.${id} AS id, v.name, v.locality FROM json_each(?) j CROSS JOIN ${table} v
    WHERE (json_extract(j.value,'$[1]') IS NULL OR v.country_code = json_extract(j.value,'$[1]')) AND length(json_extract(j.value,'$[0]')) > 2 AND instr(v.${norm}, json_extract(j.value,'$[0]')) > 0 AND v.name IS NOT NULL LIMIT 3000`;
  type Hit = Candidate & { row: number };
  const hits = await db.all<Hit>(sql("venues", "id", "normalised_name"), [ask]);
  if (env.LICENSED_DB && (await allowed(env, "provider_reference"))) hits.push(...(await new D1Adapter(env.LICENSED_DB).all<Hit>(sql("lic_clubs", "wedge_id", "norm"), [ask])));
  const out = rows.map((r, i) => { const m = pickMatch(r.requested_name, r.country_code, null, hits.filter((h) => h.row === i)); return { id: r.id, found: m ? (m.sure ? "held" : "maybe") : "none", venue: m?.id ?? null }; });
  await db.run("UPDATE course_requests SET found = json_extract(j.value,'$.found'), venue_id = json_extract(j.value,'$.venue'), looked_at = ? FROM json_each(?) j WHERE course_requests.id = json_extract(j.value,'$.id')", [nowIso(), JSON.stringify(out)]);
  return rows.length;
}

const PAGE = 50;
export async function listRequests(env: Env, o: { q: string; country: string; found: string; page: number }) {
  const db = new D1Adapter(env.CORE_DB);
  const words = normaliseName(o.q).split(" ").filter(Boolean).slice(0, 8);
  const page = Math.min(Math.max(Math.trunc(o.page) || 1, 1), 1000);
  const where = `(?1 = '' OR country_code = ?1) ${words.map((_, i) => `AND instr(normalised_name, ?${i + 3}) > 0`).join(" ")}`;
  const params = [o.country, o.found, ...words];
  type Row = { id: string; name: string; country_code: string | null; count: number; last_at: string | null; found: Found | null; venue_id: string | null };
  const [rows, counts, countries] = await Promise.all([
    db.all<Row & { total: number }>(`SELECT id, requested_name AS name, country_code, demand_count AS count, last_requested_at AS last_at, found, venue_id, COUNT(*) OVER () AS total FROM course_requests WHERE ${where} AND (?2 = '' OR COALESCE(found, 'new') = ?2) ORDER BY demand_count DESC, last_requested_at DESC, id LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`, params),
    db.all<{ found: string; n: number; asks: number }>(`SELECT COALESCE(found, 'new') AS found, COUNT(*) AS n, SUM(demand_count) AS asks FROM course_requests WHERE ${where} AND ?2 = ?2 GROUP BY 1`, params),
    db.all<{ code: string; n: number }>("SELECT country_code AS code, COUNT(*) AS n FROM course_requests WHERE country_code IS NOT NULL GROUP BY 1 ORDER BY n DESC"),
  ]);
  const ids = JSON.stringify(rows.flatMap((r) => (r.venue_id ? [r.venue_id] : [])));
  const names = new Map((await db.all<{ id: string; name: string }>("SELECT id, name FROM venues WHERE id IN (SELECT value FROM json_each(?))", [ids])).map((v) => [v.id, v.name]));
  if (env.LICENSED_DB && (await allowed(env, "provider_reference"))) for (const v of await new D1Adapter(env.LICENSED_DB).all<{ id: string; name: string }>("SELECT wedge_id AS id, name FROM lic_clubs WHERE wedge_id IN (SELECT value FROM json_each(?))", [ids])) if (!names.has(v.id)) names.set(v.id, v.name);
  return { requests: rows.map(({ total: _t, ...r }) => ({ ...r, venue_name: (r.venue_id && names.get(r.venue_id)) || null })), total: rows[0]?.total ?? 0, page, counts, countries };
}

/** For assistants: what people want most that isn't in our own data. Nothing from the provider is mentioned. */
export const mostWanted = (db: SqlDb, country: string, limit: number) => db.all(
  `SELECT r.requested_name AS name, r.country_code AS country, r.demand_count AS times_asked, r.last_requested_at AS last_asked, v.id AS our_venue_id
   FROM course_requests r LEFT JOIN venues v ON v.id = r.venue_id AND r.found = 'held' WHERE (?1 = '' OR r.country_code = ?1) ORDER BY r.demand_count DESC, r.last_requested_at DESC LIMIT ?2`, [country, limit]);
