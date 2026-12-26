/** Tournaments, where they were played and who won. From Wikidata, which gives its data away (CC0). */
import { distanceM, keyWords, nameScore, similarity } from "@hub/matching";
import type { SqlDb } from "../lib/db.js";
import { badRequest } from "../lib/errors.js";
import { nowIso } from "../lib/ids.js";

export interface Tournament { id: string; name: string; series: string | null; year: number; starts_on: string | null; ends_on: string | null; winners: string | null; place: string; country_code: string | null }
interface Row extends Tournament { at_course: number; latitude: number | null; longitude: number | null }
interface Spot { place: string; latitude: number; longitude: number }
interface Near { id: string; name: string; latitude: number; longitude: number }

export const SOURCE = { name: "Wikidata", licence: "CC0 1.0", url: "https://www.wikidata.org/" };
const COLS = "id, name, series, year, starts_on, ends_on, winners, place, country_code";
const KEPT = "tournament-places";
const FRESH_MS = 20 * 3600_000;

/** Nothing shows unless the source is approved. */
const allowed = async (db: SqlDb) => !!(await db.first("SELECT 1 FROM sources WHERE name = ? AND review_status = 'approved' AND can_store = 1", [SOURCE.name]));

/** How well a venue fits the place an event names, or 0. Neighbours share names, so "Sunningdale Heath" mustn't get Sunningdale's. */
export function fit(spot: Spot, v: Near): number {
  const score = nameScore(spot.place, v.name), m = distanceM({ lat: spot.latitude, lon: spot.longitude }, { lat: v.latitude, lon: v.longitude });
  if (score >= 0.95) return m <= 5000 ? score : 0;
  if (score < 0.8 || m > 1000) return 0;
  const said = keyWords(spot.place), extra = keyWords(v.name).some((w) => !said.some((s) => similarity(w, s) >= 0.8));
  return extra && m > 150 ? 0 : score;
}

/** Which of our venues each place is. `also` is one that isn't in the venues table, such as a club only the provider has. */
export async function venuesFor(db: SqlDb, spots: Spot[], also?: Near): Promise<Map<string, { id: string; name: string }>> {
  if (!spots.length) return new Map();
  const near = await db.all<Near & { row: number }>(
    `SELECT j.key AS row, v.id, v.name, v.latitude, v.longitude FROM json_each(?) j CROSS JOIN venues v INDEXED BY venues_place
     WHERE v.latitude BETWEEN json_extract(j.value,'$[0]') - 0.046 AND json_extract(j.value,'$[0]') + 0.046 AND v.longitude BETWEEN json_extract(j.value,'$[1]') - 0.09 AND json_extract(j.value,'$[1]') + 0.09
     AND v.status = 'published' AND v.name IS NOT NULL`, [JSON.stringify(spots.map((s) => [s.latitude, s.longitude]))]);
  const out = new Map<string, { id: string; name: string }>();
  spots.forEach((s, i) => {
    const best = [...near.filter((v) => v.row === i), ...(also ? [also] : [])]
      .map((v) => ({ v, n: fit(s, v), m: distanceM({ lat: s.latitude, lon: s.longitude }, { lat: v.latitude, lon: v.longitude }) }))
      .filter((x) => x.n > 0).sort((a, b) => b.n - a.n || a.m - b.m)[0];
    if (best) out.set(s.place, { id: best.v.id, name: best.v.name });
  });
  return out;
}

export async function tournamentsAt(db: SqlDb, v: { id: string; name: string | null; latitude: number | null; longitude: number | null }): Promise<Tournament[]> {
  if (!v.name || v.latitude === null || v.longitude === null || !(await allowed(db))) return [];
  const rows = await db.all<Row>(`SELECT ${COLS}, at_course, latitude, longitude FROM tournaments WHERE at_course = 1 AND latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ? ORDER BY year DESC, name`,
    [v.latitude - 0.046, v.latitude + 0.046, v.longitude - 0.09, v.longitude + 0.09]);
  if (!rows.length) return [];
  const spots = [...new Map(rows.map((r) => [r.place, r as Spot])).values()];
  const mine = await venuesFor(db, spots, v as Near);
  return rows.filter((r) => mine.get(r.place)?.id === v.id).map(({ at_course, latitude, longitude, ...t }) => t);
}

/** Every place we can tie to a venue. Worked out once a day, because it looks at a lot of venues. */
async function places(db: SqlDb): Promise<Map<string, { id: string; name: string }>> {
  const kept = await db.first<{ json: string; at: string }>("SELECT json, at FROM kept_answers WHERE k = ?", [KEPT]);
  if (kept && Date.now() - Date.parse(kept.at) < FRESH_MS) return new Map(JSON.parse(kept.json));
  const spots = await db.all<Spot>("SELECT place, MIN(latitude) AS latitude, MIN(longitude) AS longitude FROM tournaments WHERE at_course = 1 AND latitude IS NOT NULL AND longitude IS NOT NULL GROUP BY place");
  const found = await venuesFor(db, spots);
  await db.run("INSERT INTO kept_answers (k, json, at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET json = excluded.json, at = excluded.at", [KEPT, JSON.stringify([...found]), nowIso()]);
  return found;
}

export interface Wanted { q?: string; series?: string; year?: string; country?: string; limit?: number; offset?: number }

export async function tournaments(db: SqlDb, w: Wanted) {
  if (!(await allowed(db))) return { data: [], total: 0, source: SOURCE };
  const where: string[] = [], params: (string | number)[] = [];
  for (const word of (w.q ?? "").slice(0, 100).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6)) {
    where.push("instr(lower(name || ' ' || coalesce(series,'') || ' ' || place || ' ' || coalesce(winners,'') || ' ' || year), ?) > 0"); params.push(word);
  }
  if (w.series) { where.push("series = ?"); params.push(w.series.slice(0, 150)); }
  if (w.year) { if (!/^\d{4}$/.test(w.year)) throw badRequest("invalid_field", "year must be four digits"); where.push("year = ?"); params.push(Number(w.year)); }
  if (w.country) { where.push("country_code = ?"); params.push(w.country.slice(0, 2).toUpperCase()); }
  const rows = await db.all<Tournament & { total: number }>(`SELECT ${COLS}, COUNT(*) OVER () AS total FROM tournaments ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY year DESC, name, id LIMIT ? OFFSET ?`, [...params, w.limit ?? 5000, w.offset ?? 0]);
  const at = rows.length ? await places(db) : new Map<string, { id: string; name: string }>();
  return { data: rows.map(({ total, ...t }) => ({ ...t, venue_id: at.get(t.place)?.id ?? null })), total: rows[0]?.total ?? 0, source: SOURCE };
}
