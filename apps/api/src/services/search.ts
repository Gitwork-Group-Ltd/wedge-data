/** Venue and course search: any word order, any of name, course or town, and forgiving of typing mistakes. */
import { nameScore } from "@hub/matching";
import type { SqlDb } from "../lib/db.js";
import { normaliseName } from "../lib/normalise.js";

export const PAGE = 50;
export interface PlaceRow {
  id: string; name: string | null; country_code: string | null; region: string | null; locality: string | null; status: string; version: number | null;
  courses: { id: string; name: string | null; holes_count: number | null; par_total: number | null; version: number | null }[];
}

const COURSES = `(SELECT json_group_array(json_object('id', c.id, 'name', c.name, 'holes_count', c.holes_count, 'par_total', c.par_total, 'version',
  (SELECT p.version FROM published_heads h JOIN publications p ON p.id = h.publication_id WHERE h.root_type = 'course' AND h.root_id = c.id))) FROM courses c WHERE c.venue_id = v.id) AS courses`;
const COLS = `v.id, v.name, v.country_code, v.region, v.locality, v.status,
  (SELECT p.version FROM published_heads h JOIN publications p ON p.id = h.publication_id WHERE h.root_type = 'venue' AND h.root_id = v.id) AS version, ${COURSES}`;
const parse = (r: Omit<PlaceRow, "courses"> & { courses: string }): PlaceRow => ({ ...r, courses: JSON.parse(r.courses) as PlaceRow["courses"] });

/** These venues, in this order. */
export async function placesById(db: SqlDb, ids: string[]): Promise<PlaceRow[]> {
  const found = new Map((await db.all<Parameters<typeof parse>[0]>(`SELECT ${COLS} FROM venues v WHERE v.id IN (SELECT value FROM json_each(?))`, [JSON.stringify(ids)])).map((r) => [r.id, parse(r)]));
  return ids.flatMap((id) => found.get(id) ?? []);
}

export async function searchPlaces(db: SqlDb, o: { q: string; country: string; page: number }) {
  const words = normaliseName(o.q).split(" ").filter(Boolean).slice(0, 8);
  const country = /^[A-Za-z]{2}$/.test(o.country) ? o.country.toUpperCase() : "";
  const page = Math.min(Math.max(Math.trunc(o.page), 1), 2000);
  const where = ["(? = '' OR v.country_code = ?)", ...words.map(() => `(v.normalised_name LIKE ? OR lower(v.locality) LIKE ? OR EXISTS (SELECT 1 FROM courses c WHERE c.venue_id = v.id AND c.normalised_name LIKE ?))`)].join(" AND ");
  const params = [country, country, ...words.flatMap((w) => [`%${w}%`, `%${w}%`, `%${w}%`])];
  // Names that start with what was typed come first.
  const [total, rows, countries] = await Promise.all([
    db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM venues v WHERE ${where}`, params),
    db.all<Parameters<typeof parse>[0]>(`SELECT ${COLS} FROM venues v WHERE ${where} ORDER BY v.normalised_name IS NULL, v.normalised_name LIKE ? DESC, v.normalised_name LIMIT ${PAGE} OFFSET ?`, [...params, `${words.join(" ")}%`, (page - 1) * PAGE]),
    db.all<{ code: string; n: number }>("SELECT country_code AS code, COUNT(*) AS n FROM venues WHERE country_code IS NOT NULL GROUP BY country_code ORDER BY n DESC"),
  ]);
  if (rows.length || page > 1 || words.length === 0 || words.join("").length < 4) return { places: rows.map(parse), total: total!.n, page, countries, suggested: false };

  // Nothing matched, so look for a typing mistake: anything sharing three letters in a row, then rank by likeness.
  const bits = [...new Set(words.flatMap((w) => (w.length < 4 ? [] : Array.from({ length: w.length - 2 }, (_, i) => w.slice(i, i + 3)))))].slice(0, 20);
  if (!bits.length) return { places: [], total: 0, page, countries, suggested: false };
  const near = await db.all<{ id: string; name: string }>(
    `SELECT v.id, v.name, ${bits.map(() => "(v.normalised_name LIKE ?)").join(" + ")} AS hits FROM venues v WHERE v.name IS NOT NULL AND (? = '' OR v.country_code = ?) AND hits > 0 ORDER BY hits DESC LIMIT 150`,
    [...bits.map((b) => `%${b}%`), country, country],
  );
  const best = near.map((v) => ({ id: v.id, s: nameScore(o.q, v.name) })).filter((x) => x.s >= 0.5).sort((a, b) => b.s - a.s).slice(0, 8);
  const found = await db.all<Parameters<typeof parse>[0]>(`SELECT ${COLS} FROM venues v WHERE v.id IN (SELECT value FROM json_each(?))`, [JSON.stringify(best.map((b) => b.id))]);
  const places = best.flatMap((b) => found.filter((f) => f.id === b.id)).map(parse);
  return { places, total: places.length, page, countries, suggested: true };
}
