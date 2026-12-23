/**
 * Everything known about a venue, across three stores that never mix:
 *   ours      (hub_core)      open or our own data, served by the Data API
 *   licensed  (hub_licensed)  a paid provider's data, for Wedge's own products only
 *   osm       (hub_osm)       OpenStreetMap, under its own open licence
 * They share the Wedge ID and nothing else. They're only put side by side on screen.
 */
import type { Env } from "../env.js";
import { D1Adapter } from "../lib/db.js";
import { normaliseName } from "../lib/normalise.js";
import { inBand, type Band } from "./richness.js";
import { PAGE, placesById, searchPlaces, type PlaceRow } from "./search.js";

export interface LicCourse { id: string; name: string | null; holes_count: number | null; par_total: number | null; has_card: 0 | 1; greens: number; problems: string | null }
export interface Card {
  unit: "yards" | "metres";
  par: { men: (number | null)[]; women: (number | null)[] };
  si: { men: (number | null)[]; women: (number | null)[] };
  tees: { name: string | null; colour: string | null; lengths: (number | null)[]; rating: { men: number | null; women: number | null }; slope: { men: number | null; women: number | null } }[];
}

/** Fails closed: block the source on the Sources page and its data is gone from every screen at once. */
export async function allowed(env: Env, kind: "provider_reference" | "osm"): Promise<boolean> {
  return !!(await new D1Adapter(env.CORE_DB).first("SELECT 1 AS ok FROM sources WHERE kind = ? AND review_status = 'approved' AND can_store = 1 LIMIT 1", [kind]));
}

const COURSE_COLS = "id, name, holes_count, par_total, has_card, greens, problems";

export async function licensedVenue(env: Env, wedgeId: string) {
  if (!env.LICENSED_DB || !(await allowed(env, "provider_reference"))) return null;
  const db = new D1Adapter(env.LICENSED_DB);
  const clubs = await db.all<{ id: string; name: string; country_code: string | null; region: string | null; locality: string | null; latitude: number | null; longitude: number | null; detail_json: string; maybe_id: string | null; linked: number }>(
    "SELECT id, name, country_code, region, locality, latitude, longitude, detail_json, maybe_id, linked FROM lic_clubs WHERE wedge_id = ?", [wedgeId]);
  if (!clubs.length) return null;
  const courses = await db.all<LicCourse>(`SELECT ${COURSE_COLS} FROM lic_courses WHERE club_id IN (SELECT id FROM lic_clubs WHERE wedge_id = ?) ORDER BY has_card DESC, holes_count DESC, name`, [wedgeId]);
  const { detail_json, ...club } = clubs[0]!;
  return { club: { ...club, ...(JSON.parse(detail_json) as { address: string | null; postcode: string | null; website: string | null; phone: string | null }) }, courses };
}

export async function licensedCourse(env: Env, id: string) {
  if (!env.LICENSED_DB || !(await allowed(env, "provider_reference"))) return null;
  const r = await new D1Adapter(env.LICENSED_DB).first<LicCourse & { club_name: string; wedge_id: string; card_json: string; points_json: string | null; updated_at: string }>(
    `SELECT c.id, c.name, c.holes_count, c.par_total, c.has_card, c.greens, c.problems, c.card_json, c.points_json, c.updated_at, k.name AS club_name, k.wedge_id
     FROM lic_courses c JOIN lic_clubs k ON k.id = c.club_id WHERE c.id = ?`, [id]);
  if (!r) return null;
  const { card_json, points_json, ...rest } = r;
  return { ...rest, card: JSON.parse(card_json) as Card, points: points_json ? (JSON.parse(points_json) as number[][]) : [] };
}

export async function osmVenue(env: Env, wedgeId: string) {
  if (!(await allowed(env, "osm"))) return [];
  const rows = await new D1Adapter(env.OSM_DB).all<{ id: string; name: string | null; grade: string; holes: number; holes_par: number; holes_si: number; greens: number; tees: number; latitude: number; longitude: number; holes_json: string; shapes_json: string; data_date: string }>(
    "SELECT id, name, grade, holes, holes_par, holes_si, greens, tees, latitude, longitude, holes_json, shapes_json, data_date FROM osm_courses WHERE wedge_id = ? ORDER BY holes DESC, greens DESC LIMIT 6", [wedgeId]);
  return rows.map(({ holes_json, shapes_json, ...r }) => ({ ...r, holes_list: JSON.parse(holes_json) as unknown[], shapes: JSON.parse(shapes_json) as Record<string, string[]> }));
}

async function totals(env: Env, db: D1Database | undefined, table: "lic_totals" | "osm_totals"): Promise<Record<string, number>> {
  if (!db || !(await allowed(env, table === "lic_totals" ? "provider_reference" : "osm"))) return {};
  return Object.fromEntries((await new D1Adapter(db).all<{ k: string; n: number }>(`SELECT k, n FROM ${table}`)).map((r) => [r.k, r.n]));
}
export const licensedTotals = (env: Env) => totals(env, env.LICENSED_DB, "lic_totals");
export const osmTotals = (env: Env) => totals(env, env.OSM_DB, "osm_totals");

export interface LayeredPlace extends PlaceRow { cards: number; greens: number; licensed: boolean }

/** The venues in one band of completeness. Ours only, since the band is about how far our own data has got. */
export async function searchBand(env: Env, o: { band: Band; country: string; page: number }) {
  const db = new D1Adapter(env.CORE_DB), page = Math.min(Math.max(Math.trunc(o.page) || 1, 1), 2000), country = /^[A-Za-z]{2}$/.test(o.country) ? o.country.toUpperCase() : "";
  const [{ ids, total }, countries] = await Promise.all([inBand(env, { band: o.band, country, page, size: PAGE }), db.all<{ code: string; n: number }>("SELECT country_code AS code, COUNT(*) AS n FROM venues WHERE country_code IS NOT NULL GROUP BY country_code ORDER BY n DESC")]);
  const rows = await placesById(db, ids);
  return { places: rows.map((p) => ({ ...p, cards: 0, greens: 0, licensed: false })), total, page, countries, suggested: false };
}

/** Our own venues first, then the provider's clubs we hold nothing of our own on yet, as one list. */
export async function searchEverything(env: Env, o: { q: string; country: string; page: number }) {
  const ours = await searchPlaces(new D1Adapter(env.CORE_DB), o);
  if (!env.LICENSED_DB || !(await allowed(env, "provider_reference"))) return { ...ours, places: ours.places.map((p) => ({ ...p, cards: 0, greens: 0, licensed: false })) };
  const db = new D1Adapter(env.LICENSED_DB);
  const words = normaliseName(o.q).split(" ").filter(Boolean).slice(0, 8);
  const country = /^[A-Za-z]{2}$/.test(o.country) ? o.country.toUpperCase() : "";
  const where = ["linked = 0", "(? = '' OR country_code = ?)", ...words.map(() => "(norm LIKE ? OR lower(locality) LIKE ? OR EXISTS (SELECT 1 FROM lic_courses c WHERE c.club_id = lic_clubs.id AND lower(c.name) LIKE ?))")].join(" AND ");
  const params = [country, country, ...words.flatMap((w) => [`%${w}%`, `%${w}%`, `%${w}%`])];
  const oursTotal = ours.suggested ? 0 : ours.total;
  const from = Math.max(0, (Math.max(ours.page, 1) - 1) * PAGE - oursTotal);
  const room = ours.suggested ? PAGE : Math.max(0, PAGE - ours.places.length);
  // With nothing typed the total is already known. Otherwise one pass gives the count and the page together.
  const known = await licensedTotals(env);
  const countries = Object.entries(known).flatMap(([k, n]) => (k.startsWith("country:") ? [{ code: k.slice(8), n }] : []));
  type Club = { wedge_id: string; name: string; country_code: string | null; region: string | null; locality: string | null; total: number };
  const list = await db.all<Club>(`SELECT wedge_id, name, country_code, region, locality${words.length ? ", COUNT(*) OVER () AS total" : ""} FROM lic_clubs WHERE ${where} ORDER BY norm LIKE ? DESC, norm LIMIT ? OFFSET ?`, [...params, `${words.join(" ")}%`, Math.max(room, 1), from]);
  const all = words.length ? (list[0]?.total ?? (from ? (await db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM lic_clubs WHERE ${where}`, params))!.n : 0))
    : country ? (known[`country:${country}`] ?? 0) : (known.clubs ?? 0) - (known.linked ?? 0);
  const more = { n: all };
  const rows = room === 0 ? [] : list;
  // An exact match in the provider's list beats a spelling guess from ours.
  const exact = more.n > 0;
  const mine = ours.suggested && exact ? [] : ours.places;
  const theirs = rows.map((r) => ({ id: r.wedge_id, name: r.name, country_code: r.country_code, region: r.region, locality: r.locality, status: "licensed", version: null, courses: [] as PlaceRow["courses"] }));
  const ids = JSON.stringify([...mine, ...theirs].map((p) => p.id));
  const facts = await db.all<{ wedge_id: string; id: string; name: string | null; holes_count: number | null; par_total: number | null; has_card: number; greens: number }>(
    "SELECT k.wedge_id, c.id, c.name, c.holes_count, c.par_total, c.has_card, c.greens FROM lic_clubs k JOIN lic_courses c ON c.club_id = k.id WHERE k.wedge_id IN (SELECT value FROM json_each(?))", [ids]);
  const by = new Map<string, typeof facts>();
  for (const f of facts) by.set(f.wedge_id, [...(by.get(f.wedge_id) ?? []), f]);
  const dress = (p: PlaceRow, licensed: boolean): LayeredPlace => {
    const f = by.get(p.id) ?? [];
    return { ...p, licensed, courses: p.courses.length ? p.courses : f.map((x) => ({ id: x.id, name: x.name, holes_count: x.holes_count, par_total: x.par_total, version: null })), cards: f.filter((x) => x.has_card).length, greens: f.filter((x) => x.greens > 0).length };
  };
  const count = new Map(ours.countries.map((c) => [c.code, c.n]));
  for (const c of countries) count.set(c.code, (count.get(c.code) ?? 0) + c.n);
  return {
    places: [...mine.map((p) => dress(p, false)), ...theirs.map((p) => dress(p, true))],
    total: (ours.suggested && exact ? 0 : ours.total) + more.n, page: ours.page, suggested: ours.suggested && !exact,
    countries: [...count].map(([code, n]) => ({ code, n })).sort((a, b) => b.n - a.n),
  };
}
