/**
 * Everything known about a venue, across three stores that never mix:
 *   ours      (hub_core)      open or our own data, served by the Data API
 *   licensed  (hub_licensed)  a paid provider's data, for Wedge's own products only
 *   osm       (hub_osm)       OpenStreetMap, under its own open licence
 * They share the Wedge ID and nothing else. They're only put side by side on screen.
 */
import { climbsAt } from "./places.js";
import { guideFor, summary, type MapHoleIn } from "@hub/scoring";
import type { Env } from "../env.js";
import { D1Adapter } from "../lib/db.js";
import { normaliseName } from "../lib/normalise.js";
import { inBand, type Band } from "./richness.js";
import { indexable, lookUp, PAGE, placesById, searchPlaces, venueCounts, type Count, type PlaceRow } from "./search.js";

export interface LicCourse { id: string; name: string | null; holes_count: number | null; par_total: number | null; has_card: 0 | 1; greens: number; problems: string | null }
export interface Card {
  unit: "yards" | "metres";
  par: { men: (number | null)[]; women: (number | null)[] };
  si: { men: (number | null)[]; women: (number | null)[] };
  tees: { name: string | null; colour: string | null; lengths: (number | null)[]; rating: { men: number | null; women: number | null }; slope: { men: number | null; women: number | null } }[];
}

/** What the open scorecards' source is called in the registry. */
export const OPEN_CARDS = "yardage-hub";
export interface OpenCard {
  par: number[]; si: number[] | null; par_w?: number[]; si_w?: number[];
  tees: { name: string; yards: number; lengths: number[]; /** Holes whose par is different from these tees. */ pars?: Record<string, number>; ratings: { who: "men" | "women" | null; rating: number | null; slope: number | null }[] }[];
}

/** Fails closed: block the source on the Sources page and its data is gone from every screen at once. */
export async function allowed(env: Env, kind: "provider_reference" | "osm" | "open_cards"): Promise<boolean> {
  // The open scorecards share the map's licence and its database, but they're a source of their own to approve or block.
  const cards = kind === "open_cards";
  return !!(await new D1Adapter(env.CORE_DB).first(`SELECT 1 AS ok FROM sources WHERE kind = ?1 AND name ${cards ? "=" : "<>"} ?2 AND review_status = 'approved' AND can_store = 1 LIMIT 1`, [cards ? "osm" : kind, OPEN_CARDS]));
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
  const high = rows[0] ? await climbsAt(new D1Adapter(env.OSM_DB), rows[0].latitude, rows[0].longitude, rows.map((r) => r.id)) : {};
  return rows.map(({ holes_json, shapes_json, ...r }) => ({ ...r, holes_list: JSON.parse(holes_json) as MapHoleIn[], shapes: JSON.parse(shapes_json) as Record<string, string[]>, climbs: high[r.id]?.[2] ?? null, altitude_m: high[r.id]?.[0] ?? null }));
}

/** Scorecards under the map's open licence. A club with three nines has a card for each pair, so there can be several. */
export async function openCards(env: Env, wedgeId: string) {
  if (!(await allowed(env, "open_cards"))) return [];
  const rows = await new D1Adapter(env.OSM_DB).all<{ id: string; name: string; club: string | null; holes: number; par: number | null; card_json: string; data_date: string }>(
    "SELECT id, name, club, holes, par, card_json, data_date FROM open_cards WHERE wedge_id = ? ORDER BY holes DESC, name LIMIT 8", [wedgeId]);
  return rows.map(({ card_json, ...r }) => ({ ...r, card: JSON.parse(card_json) as OpenCard }));
}

/** The mapped holes at a venue in words and yards, for the AI. Whole course maps would be far too much to read. */
export async function holesAt(env: Env, wedgeId: string) {
  const maps = (await osmVenue(env, wedgeId)).filter((m) => m.holes > 0).slice(0, 3);
  const yd = (m: number) => Math.round(m * 1.0936);
  const cards = (await openCards(env, wedgeId)).slice(0, 3);
  return {
    venue_id: wedgeId, source: "OpenStreetMap", measured: "Yards along the line of play, from a map",
    ...(maps.length ? {} : { note: "No holes are mapped here yet" }),
    ...(cards.length ? {
      scorecards_from: "yardage-hub, printed on the club's card. Where it disagrees with the map, the card is right",
      scorecards: cards.map((c) => ({
        name: c.name, holes: c.holes, par: c.par,
        tees: c.card.tees.map((t) => [`${t.name}: ${t.yards} yd`, ...t.ratings.map((r) => [r.who, r.rating !== null && `course rating ${r.rating}`, r.slope !== null && `slope ${r.slope}`].filter(Boolean).join(" "))].join(", ")),
        each: c.card.par.map((p, i) => `${i + 1}: par ${p}${c.card.si ? `, SI ${c.card.si[i]}` : ""}, ${c.card.tees.map((t) => t.lengths[i]).join("/")} yd`),
      })),
    } : {}),
    courses: maps.map((m) => {
      const g = guideFor(m.holes_list, m.shapes, m.climbs), s = summary(g);
      return {
        name: m.name, holes: s.holes, par: s.par, yards: yd(s.length_m),
        each: g.slice(0, 36).map((h) => [
          `${h.course ? `${h.course} ` : ""}${h.n ?? h.ref ?? "?"}:`, h.par && `par ${h.par}`, h.si && `SI ${h.si}`, `${(h.tees_m.length ? h.tees_m : [h.length_m]).map(yd).join("/")} yd`,
          h.dogleg && `bends ${h.dogleg.way} at ${yd(h.dogleg.at_m)}`, h.green && `green ${yd(h.green.depth_m)} deep by ${yd(h.green.width_m)} wide`,
          `${h.bunkers.fairway} fairway and ${h.bunkers.green} greenside bunkers`, h.water && (h.water.carry_m ? `${yd(h.water.carry_m)} to clear water` : `water beside it from ${yd(h.water.from_m)}`),
          h.climb_m !== null && `green ${Math.abs(h.climb_m)} m ${h.climb_m < 0 ? "below" : "above"} the tee`,
        ].filter(Boolean).join(", ").replace(":,", ":")),
      };
    }),
  };
}

async function totals(env: Env, db: D1Database | undefined, table: "lic_totals" | "osm_totals"): Promise<Record<string, number>> {
  if (!db || !(await allowed(env, table === "lic_totals" ? "provider_reference" : "osm"))) return {};
  return Object.fromEntries((await new D1Adapter(db).all<{ k: string; n: number }>(`SELECT k, n FROM ${table}`)).map((r) => [r.k, r.n]));
}
export const licensedTotals = (env: Env) => totals(env, env.LICENSED_DB, "lic_totals");
export const osmTotals = (env: Env) => totals(env, env.OSM_DB, "osm_totals");

export interface LayeredPlace extends PlaceRow { cards: number; greens: number; licensed: boolean; /** Of the longest course, from its longest tees. */ yards: number | null; par: number | null; holes: number | null }

interface Fact { wedge_id: string; id: string; name: string | null; holes_count: number | null; par_total: number | null; has_card: number; greens: number; yards: number | null }
const factsFor = (db: D1Adapter, ids: string[]) => db.all<Fact>(
  "SELECT k.wedge_id, c.id, c.name, c.holes_count, c.par_total, c.has_card, c.greens, c.yards FROM lic_clubs k JOIN lic_courses c ON c.club_id = k.id WHERE k.wedge_id IN (SELECT value FROM json_each(?))", [JSON.stringify(ids)]);
function dress(p: PlaceRow, licensed: boolean, f: Fact[]): LayeredPlace {
  const long = f.filter((x) => x.yards).sort((a, b) => b.yards! - a.yards!)[0];
  return {
    ...p, licensed, courses: p.courses.length ? p.courses : f.map((x) => ({ id: x.id, name: x.name, holes_count: x.holes_count, par_total: x.par_total, version: null })),
    cards: f.filter((x) => x.has_card).length, greens: f.filter((x) => x.greens > 0).length, yards: long?.yards ?? null, par: long?.par_total ?? null, holes: long?.holes_count ?? null,
  };
}
const KIND = /^(course|short_course|range|indoor|mini_golf|shop_or_lessons|other|unsure)$/;
/** Ours and the clubs only the provider has, added up. */
function together(ours: Count[], known: Record<string, number>): Count[] {
  const count = new Map(ours.map((c) => [c.code, c.n]));
  for (const [k, n] of Object.entries(known)) if (k.startsWith("country:")) count.set(k.slice(8), (count.get(k.slice(8)) ?? 0) + n);
  return [...count].map(([code, n]) => ({ code, n })).sort((a, b) => b.n - a.n);
}

/** Sorted or narrowed by something other than the name. Length comes from the provider's cards, so it covers only venues with one. */
export async function browse(env: Env, o: { q: string; country: string; band: string; kind: string; sort: string; who: string; page: number }) {
  const db = new D1Adapter(env.CORE_DB), page = Math.min(Math.max(Math.trunc(o.page) || 1, 1), 2000), country = /^[A-Za-z]{2}$/.test(o.country) ? o.country.toUpperCase() : "";
  const pick = { band: (["green", "amber", "red"].includes(o.band) ? o.band : "") as Band | "", kind: KIND.test(o.kind) ? o.kind : "", words: normaliseName(o.q).split(" ").filter(Boolean).slice(0, 8), country };
  const lic = env.LICENSED_DB && (await allowed(env, "provider_reference")) ? new D1Adapter(env.LICENSED_DB) : null;
  let ids: string[], total: number;
  const byLength = o.sort === "long" || o.sort === "short", byScore = o.sort === "full" || o.sort === "empty";
  const linked = async () => (await lic!.all<{ id: string }>("SELECT DISTINCT wedge_id AS id FROM lic_clubs WHERE linked = 1")).map((r) => r.id);
  // A length only comes from a card, and only our own venues have a score, so each kind of order starts from the store that knows.
  if (lic && (byLength || o.who === "only-paid" || (o.who === "paid" && !byScore))) {
    const only = pick.band || pick.kind ? JSON.stringify((await inBand(env, { ...pick, words: [], page: 1, size: 100_000 })).ids) : null;
    const rows = await lic.all<{ id: string; n: number }>(
      `SELECT k.wedge_id AS id, MAX(c.yards) AS y, MIN(k.norm) AS name, COUNT(*) OVER () AS n FROM lic_clubs k ${byLength ? "" : "LEFT "}JOIN lic_courses c ON c.club_id = k.id AND c.yards IS NOT NULL AND c.holes_count >= 18
       WHERE (?1 = '' OR k.country_code = ?1) AND (?2 IS NULL OR k.wedge_id IN (SELECT value FROM json_each(?2)))${o.who === "only-paid" ? " AND k.linked = 0" : o.who === "wedge" ? " AND k.linked = 1" : o.who === "only-wedge" ? " AND 0" : ""}
         ${pick.words.map((_, i) => ` AND (k.norm LIKE ?${i + 5} OR lower(k.locality) LIKE ?${i + 5})`).join("")}
       GROUP BY k.wedge_id ORDER BY ${byLength ? `y ${o.sort === "long" ? "DESC" : ""}, k.wedge_id` : "name"} LIMIT ?3 OFFSET ?4`, [country, only, PAGE, (page - 1) * PAGE, ...pick.words.map((w) => `%${w}%`)]);
    ids = rows.map((r) => r.id); total = rows[0]?.n ?? 0;
  } else {
    const among = lic && o.who === "only-wedge" ? { ids: await linked(), not: true } : lic && o.who === "paid" ? { ids: await linked(), not: false } : undefined;
    ({ ids, total } = await inBand(env, { ...pick, up: o.sort === "empty", named: !!o.who && !byScore, ...(among && { among }), page, size: PAGE }));
  }
  const [ours, facts, clubs, codes, known] = await Promise.all([
    placesById(db, ids), lic ? factsFor(lic, ids) : [],
    lic ? lic.all<{ wedge_id: string; name: string; country_code: string | null; region: string | null; locality: string | null }>("SELECT wedge_id, name, country_code, region, locality FROM lic_clubs WHERE linked = 0 AND wedge_id IN (SELECT value FROM json_each(?))", [JSON.stringify(ids)]) : [],
    venueCounts(db, false).then((l) => l.filter((c) => c.code)), licensedTotals(env),
  ]);
  const mine = new Map(ours.map((p) => [p.id, p])), theirs = new Map(clubs.map((c) => [c.wedge_id, c]));
  const places = ids.flatMap((id) => {
    const p = mine.get(id), t = theirs.get(id), f = facts.filter((x) => x.wedge_id === id);
    if (p) return [dress(p, false, f)];
    return t ? [dress({ id, name: t.name, country_code: t.country_code, region: t.region, locality: t.locality, status: "licensed", version: null, courses: [] }, true, f)] : [];
  });
  // Only our own venues have a kind or a score, so the provider's are left out of the count there.
  return { places, total, page, countries: byLength || o.who.endsWith("paid") ? together(codes, known) : codes, suggested: false };
}

/** How many venues and courses there are, and whose. Ours are the live ones. */
export async function tallyUp(env: Env) {
  const db = new D1Adapter(env.CORE_DB);
  const [mine, coming, lic, osm] = await Promise.all([
    db.first<{ venues: number; cards: number }>("SELECT (SELECT COALESCE(SUM(n), 0) FROM venue_counts WHERE status = 'published') AS venues, (SELECT COUNT(*) FROM courses WHERE status = 'published' AND par_total IS NOT NULL) AS cards"),
    db.first<{ n: number }>("SELECT COALESCE(SUM(venues - published), 0) AS n FROM import_batches WHERE state IN ('needs_review','publishing')"),
    licensedTotals(env), allowed(env, "osm").then((ok) => (ok ? new D1Adapter(env.OSM_DB).first<{ n: number }>("SELECT COUNT(wedge_id) AS n FROM osm_courses") : null)),
  ]);
  // One of ours counts towards the total only where the provider has nothing at that venue.
  const db2 = env.LICENSED_DB && lic.clubs ? new D1Adapter(env.LICENSED_DB) : null;
  const [linked, unmatched] = db2 ? await Promise.all([
    db2.all<{ id: string }>("SELECT DISTINCT wedge_id AS id FROM lic_clubs WHERE linked = 1"),
    db2.first<{ n: number }>("SELECT COUNT(*) AS n FROM lic_courses c JOIN lic_clubs k ON k.id = c.club_id WHERE k.linked = 0"),
  ]) : [[], null];
  const mapped = osm?.n ?? 0, shared = osm && linked.length ? (await new D1Adapter(env.OSM_DB).first<{ n: number }>("SELECT COUNT(*) AS n FROM osm_courses WHERE wedge_id IN (SELECT value FROM json_each(?))", [JSON.stringify(linked.map((l) => l.id))]))!.n : 0;
  const ours = mine!.venues, paid = lic.clubs ?? 0, both = Math.min(ours, lic.linked ?? 0);
  return { all: ours + paid - both, wedge: ours, paid, both, only_wedge: ours - both, only_paid: paid - both, coming: coming!.n, courses: { all: (lic.courses ?? 0) + mapped - shared, wedge: mapped, paid: lic.courses ?? 0, only_wedge: mapped - shared, only_paid: unmatched?.n ?? 0 }, wedge_cards: mine!.cards, paid_cards: lic.cards ?? 0 };
}

/** Our own venues first, then the provider's clubs we hold nothing of our own on yet, as one list. */
export async function searchEverything(env: Env, o: { q: string; country: string; page: number }) {
  const ours = await searchPlaces(new D1Adapter(env.CORE_DB), o);
  if (!env.LICENSED_DB || !(await allowed(env, "provider_reference"))) return { ...ours, places: ours.places.map((p) => dress(p, false, [])) };
  const db = new D1Adapter(env.LICENSED_DB);
  const words = normaliseName(o.q).split(" ").filter(Boolean).slice(0, 8);
  const country = /^[A-Za-z]{2}$/.test(o.country) ? o.country.toUpperCase() : "", long = words.filter(indexable);
  const where = ["linked = 0", "(? = '' OR country_code = ?)", ...(words.length ? [long.length ? "id IN (SELECT club_id FROM lic_search WHERE lic_search MATCH ?)" : "norm LIKE ?"] : [])].join(" AND ");
  const params = [country, country, ...(words.length ? [long.length ? `words : (${lookUp(long, " AND ")})` : `${words.join(" ")}%`] : [])];
  const oursTotal = ours.suggested ? 0 : ours.total;
  const from = Math.max(0, (Math.max(ours.page, 1) - 1) * PAGE - oursTotal);
  const room = ours.suggested ? PAGE : Math.max(0, PAGE - ours.places.length);
  // With nothing typed the total is already known. Otherwise one pass gives the count and the page together.
  const known = await licensedTotals(env);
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
  const facts = await factsFor(db, [...mine, ...theirs].map((p) => p.id));
  const by = (p: PlaceRow) => facts.filter((f) => f.wedge_id === p.id);
  return {
    places: [...mine.map((p) => dress(p, false, by(p))), ...theirs.map((p) => dress(p, true, by(p)))],
    total: (ours.suggested && exact ? 0 : ours.total) + more.n, page: ours.page, suggested: ours.suggested && !exact,
    countries: together(ours.countries, known),
  };
}
