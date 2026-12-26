/** Venue and course search: any word order, any of name, course or town, and forgiving of typing mistakes. */
import { nameScore } from "@hub/matching";
import type { SqlDb } from "../lib/db.js";
import { normaliseName } from "../lib/normalise.js";

export const PAGE = 50;
/** The most names compared when guessing at a typing mistake. */
const MOST_ALIKE = 1500;
export interface PlaceRow {
  id: string; name: string | null; english_name?: string | null; country_code: string | null; region: string | null; locality: string | null; status: string; version: number | null;
  courses: { id: string; name: string | null; holes_count: number | null; par_total: number | null; version: number | null }[];
}

const COURSES = `(SELECT json_group_array(json_object('id', c.id, 'name', c.name, 'holes_count', c.holes_count, 'par_total', c.par_total, 'version',
  (SELECT p.version FROM published_heads h JOIN publications p ON p.id = h.publication_id WHERE h.root_type = 'course' AND h.root_id = c.id))) FROM courses c WHERE c.venue_id = v.id) AS courses`;
const COLS = `v.id, v.name, v.english_name, v.country_code, v.region, v.locality, v.status,
  (SELECT p.version FROM published_heads h JOIN publications p ON p.id = h.publication_id WHERE h.root_type = 'venue' AND h.root_id = v.id) AS version, ${COURSES}`;
const parse = (r: Omit<PlaceRow, "courses"> & { courses: string }): PlaceRow => ({ ...r, courses: JSON.parse(r.courses) as PlaceRow["courses"] });

/** These venues, in this order. */
export async function placesById(db: SqlDb, ids: string[]): Promise<PlaceRow[]> {
  const found = new Map((await db.all<Parameters<typeof parse>[0]>(`SELECT ${COLS} FROM venues v WHERE v.id IN (SELECT value FROM json_each(?))`, [JSON.stringify(ids)])).map((r) => [r.id, parse(r)]));
  return ids.flatMap((id) => found.get(id) ?? []);
}

/** Three letters is the least the index can look up. Quoted, so nothing typed is ever read as a search instruction. */
export const lookUp = (words: string[], join = " ") => words.map((w) => `"${w.replace(/"/g, "")}"`).join(join);
export const indexable = (w: string) => [...w].length >= 3;

export interface Count { code: string; n: number }
/** Venues in each country, from figures kept as they change. */
export const venueCounts = (db: SqlDb, live: boolean) => db.all<Count>(`SELECT country_code AS code, SUM(n) AS n FROM venue_counts WHERE n > 0 ${live ? "AND status = 'published'" : ""} GROUP BY country_code ORDER BY SUM(n) DESC, country_code`);

export async function searchPlaces(db: SqlDb, o: { q: string; country: string; page: number }) {
  const words = normaliseName(o.q).split(" ").filter(Boolean).slice(0, 8);
  const country = /^[A-Za-z]{2}$/.test(o.country) ? o.country.toUpperCase() : "";
  const page = Math.min(Math.max(Math.trunc(o.page), 1), 2000), from = (page - 1) * PAGE;
  const counts = await venueCounts(db, false);
  const countries = counts.filter((c) => c.code);

  if (!words.length) {
    // The index is already in name order, so this reads one page and no more.
    const rows = await db.all<{ id: string }>(`SELECT id FROM venues WHERE normalised_name IS NOT NULL ${country ? "AND country_code = ?" : ""} ORDER BY normalised_name LIMIT ${PAGE} OFFSET ?`, [...(country ? [country] : []), from]);
    return { places: await placesById(db, rows.map((r) => r.id)), total: (country ? countries.filter((c) => c.code === country) : counts).reduce((t, c) => t + c.n, 0), page, countries, suggested: false };
  }

  const long = words.filter(indexable), start = words.join(" ");
  const every = words.map(() => `(v.normalised_name LIKE ? OR lower(v.locality) LIKE ?)`).join(" AND ");
  // By the venue's own name and town, or with one of its courses. One or two letters only match the start of a name.
  const own = long.length ? "SELECT rowid AS r FROM venues_fts WHERE venues_fts MATCH ?" : "SELECT rowid AS r FROM venues WHERE normalised_name >= ? AND normalised_name < ?";
  const near = `WITH hit AS (SELECT v.id, v.normalised_name AS name FROM venues v WHERE v.rowid IN (${own}) AND ${every}
      UNION SELECT v.id, v.normalised_name FROM courses c CROSS JOIN venues v ON v.id = c.venue_id WHERE ${words.map(() => "instr(c.normalised_name || ' ' || COALESCE(v.normalised_name, '') || ' ' || lower(COALESCE(v.locality, '')), ?) > 0").join(" AND ")})
    SELECT hit.id, COUNT(*) OVER () AS n FROM hit ${country ? "JOIN venues x ON x.id = hit.id AND x.country_code = ?" : ""} ORDER BY hit.name IS NULL, hit.name LIKE ? DESC, hit.name LIMIT ${PAGE} OFFSET ?`;
  const params = [...(long.length ? [lookUp(long)] : [start, `${start}\u{10ffff}`]), ...words.flatMap((w) => [`%${w}%`, `%${w}%`]), ...words, ...(country ? [country] : []), `${start}%`, from];
  const rows = await db.all<{ id: string; n: number }>(near, params);
  if (rows.length || page > 1 || words.join("").length < 4) return { places: await placesById(db, rows.map((r) => r.id)), total: rows[0]?.n ?? 0, page, countries, suggested: false };

  // Nothing matched, so look for a typing mistake: names sharing three letters in a row, then rank by likeness.
  const bits = [...new Set(words.flatMap((w) => (w.length < 4 ? [] : Array.from({ length: w.length - 2 }, (_, i) => w.slice(i, i + 3)))))].slice(0, 20);
  // The rarest say the most and cost the least, so common ones like "gol" are only used when there's nothing better.
  const known = bits.length ? await db.all<{ term: string; doc: number }>("SELECT term, doc FROM venues_vocab WHERE term IN (SELECT value FROM json_each(?)) ORDER BY doc", [JSON.stringify(bits)]) : [];
  let room = MOST_ALIKE;
  const use = known.filter((k, i) => (room -= k.doc) >= 0 || i === 0).map((k) => k.term);
  if (!use.length) return { places: [], total: 0, page, countries, suggested: false };
  const alike = await db.all<{ id: string; name: string }>(
    `SELECT v.id, v.name FROM venues v WHERE v.rowid IN (SELECT rowid FROM venues_fts WHERE venues_fts MATCH ? LIMIT ${MOST_ALIKE}) AND v.name IS NOT NULL ${country ? "AND v.country_code = ?" : ""}`, [lookUp(use, " OR "), ...(country ? [country] : [])]);
  const best = alike.map((v) => ({ id: v.id, s: nameScore(o.q, v.name) })).filter((x) => x.s >= 0.5).sort((a, b) => b.s - a.s).slice(0, 8);
  const places = await placesById(db, best.map((b) => b.id));
  return { places, total: places.length, page, countries, suggested: true };
}
