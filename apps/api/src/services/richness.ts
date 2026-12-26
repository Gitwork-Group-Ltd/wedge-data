/**
 * How complete each venue is, out of 100, and whether we need the paid provider for any of it.
 *
 * Only our own and open data counts towards the score, so it says how far Wedge has got by itself.
 * A venue earns the W when the provider has nothing on it that we don't. Counts and yes or no answers are all
 * that's ever compared: no provider value leaves its own database.
 */
import type { Env } from "../env.js";
import { D1Adapter, type SqlDb } from "../lib/db.js";
import { allowed } from "./layered.js";
import { SHORT_SQL } from "./organise.js";
import { aerialCountries } from "./photos.js";

/** `ours` reads a venue as v, `theirs` a provider's club as k. The lists marked @ are worked out in OpenStreetMap's own database. */
const LIST = [
  { key: "address", label: "Address", weight: 10, ours: "v.address IS NOT NULL OR (v.locality IS NOT NULL AND v.postcode IS NOT NULL)", theirs: "json_extract(k.detail_json,'$.address') IS NOT NULL" },
  { key: "position", label: "Position on the map", weight: 10, ours: "v.latitude IS NOT NULL", theirs: "k.latitude IS NOT NULL" },
  { key: "website", label: "Website", weight: 10, ours: "v.website IS NOT NULL", theirs: "json_extract(k.detail_json,'$.website') IS NOT NULL" },
  { key: "phone", label: "Phone", weight: 5, ours: "v.phone IS NOT NULL", theirs: "json_extract(k.detail_json,'$.phone') IS NOT NULL" },
  { key: "hours", label: "Opening times", weight: 10, ours: "v.opening_hours IS NOT NULL OR v.id IN (SELECT value FROM json_each(@hours))", theirs: "0" },
  { key: "photo", label: "Photo or aerial view", weight: 10, ours: `EXISTS (SELECT 1 FROM venue_photos x JOIN sources s ON s.id = x.source_id WHERE x.venue_id = v.id AND x.hidden_by IS NULL AND s.review_status = 'approved')
     OR EXISTS (SELECT 1 FROM json_each(@aerial) a WHERE v.country_code = json_extract(a.value,'$[0]') AND v.longitude BETWEEN json_extract(a.value,'$[1]') AND json_extract(a.value,'$[3]') AND v.latitude BETWEEN json_extract(a.value,'$[2]') AND json_extract(a.value,'$[4]'))`, theirs: "0" },
  { key: "holes", label: "Number of holes", weight: 10, ours: "v.holes_total IS NOT NULL OR EXISTS (SELECT 1 FROM courses c WHERE c.venue_id = v.id AND c.status = 'published' AND c.holes_count IS NOT NULL) OR v.id IN (SELECT value FROM json_each(@holes))", theirs: "EXISTS (SELECT 1 FROM lic_courses c WHERE c.club_id = k.id AND c.holes_count IS NOT NULL)" },
  { key: "card", label: "Scorecard", weight: 20, ours: "EXISTS (SELECT 1 FROM courses c WHERE c.venue_id = v.id AND c.status = 'published' AND c.par_total IS NOT NULL) OR v.id IN (SELECT value FROM json_each(@cards))", theirs: "EXISTS (SELECT 1 FROM lic_courses c WHERE c.club_id = k.id AND c.has_card = 1)" },
  { key: "map", label: "Greens mapped", weight: 10, ours: "v.id IN (SELECT value FROM json_each(@maps))", theirs: "EXISTS (SELECT 1 FROM lic_courses c WHERE c.club_id = k.id AND c.greens > 0)" },
  { key: "story", label: "Designer or year opened", weight: 5, ours: "v.opened_year IS NOT NULL OR v.designer IS NOT NULL", theirs: "0" },
] as const;
export type PartKey = (typeof LIST)[number]["key"];
export const PARTS = LIST.map(({ key, label, weight }) => ({ key, label, weight }));
export type Band = "green" | "amber" | "red";
export const [GREEN, AMBER] = [75, 40];
export const band = (score: number): Band => (score >= GREEN ? "green" : score >= AMBER ? "amber" : "red");

/** Every part as one number, a bit for each. Always read from a MATERIALIZED step, or SQLite works it out again each time it's mentioned. */
const mask = (side: "ours" | "theirs") => LIST.map((p, i) => `(CASE WHEN ${p[side]} THEN ${1 << i} ELSE 0 END)`).join(" + ");
const score = (m: string) => LIST.map((p, i) => `((${m} >> ${i}) & 1) * ${p.weight}`).join(" + ");
const has = (m: number, i: number) => ((m >> i) & 1) === 1;
const total = (m: number) => LIST.reduce((n, p, i) => n + (has(m, i) ? p.weight : 0), 0);

async function lists(env: Env, db: SqlDb, ids: string[] | null) {
  const osm = await allowed(env, "osm")
    ? await new D1Adapter(env.OSM_DB).all<{ w: string; map: number; hours: number; holes: number }>(`SELECT wedge_id AS w, MAX(greens >= 9) AS map, MAX(opening_hours IS NOT NULL) AS hours, MAX(holes IN (9,18,27,36,45,54)) AS holes FROM osm_courses WHERE wedge_id IS NOT NULL ${ids ? "AND wedge_id IN (SELECT value FROM json_each(?))" : "AND (greens >= 9 OR opening_hours IS NOT NULL)"} GROUP BY wedge_id`, ids ? [JSON.stringify(ids)] : [])
    : [];
  const cards = await allowed(env, "open_cards")
    ? await new D1Adapter(env.OSM_DB).all<{ w: string }>(`SELECT DISTINCT wedge_id AS w FROM open_cards WHERE wedge_id ${ids ? "IN (SELECT value FROM json_each(?))" : "IS NOT NULL"}`, ids ? [JSON.stringify(ids)] : [])
    : [];
  // Two lists share the last parameter, so the numbers after it never move.
  return { maps: JSON.stringify(osm.filter((o) => o.map).map((o) => o.w)), hours: JSON.stringify(osm.filter((o) => o.hours).map((o) => o.w)), aerial: JSON.stringify(await aerialCountries(db)), holes: JSON.stringify({ holes: osm.filter((o) => o.holes).map((o) => o.w), cards: cards.map((c) => c.w) }) };
}
/** D1 takes numbered parameters, not named ones. The lists always come first. */
const bind = (sql: string, l: Awaited<ReturnType<typeof lists>>) => ({ sql: sql.replaceAll("@maps", "?1").replaceAll("@hours", "?2").replaceAll("@aerial", "?3").replaceAll("@holes", "?4, '$.holes'").replaceAll("@cards", "?4, '$.cards'"), params: [l.maps, l.hours, l.aerial, l.holes] as (string | number)[] });

export interface Richness { score: number; band: Band; own: boolean; parts: { key: PartKey; label: string; from: "wedge" | "provider" | null }[]; with_provider: number }

/** For the venues on one page. Clubs only the provider has are given their own Wedge ID too, so they're scored the same way. */
export async function richnessOf(env: Env, ids: string[], osm = true): Promise<Map<string, Richness>> {
  if (!ids.length) return new Map();
  const db = new D1Adapter(env.CORE_DB), json = JSON.stringify(ids);
  const q = bind(`SELECT v.id, ${mask("ours")} AS m FROM venues v WHERE v.status = 'published' AND v.id IN (SELECT value FROM json_each(?5))`, await lists(env, db, osm ? ids : []));
  const [ours, theirs] = await Promise.all([
    db.all<{ id: string; m: number }>(q.sql, [...q.params, json]),
    env.LICENSED_DB && (await allowed(env, "provider_reference")) ? new D1Adapter(env.LICENSED_DB).all<{ id: string; m: number }>(`SELECT k.wedge_id AS id, ${mask("theirs")} AS m FROM lic_clubs k WHERE k.wedge_id IN (SELECT value FROM json_each(?))`, [json]) : [],
  ]);
  const mine = new Map(ours.map((r) => [r.id, r.m])), paid = new Map<string, number>();
  for (const t of theirs) paid.set(t.id, (paid.get(t.id) ?? 0) | t.m);
  return new Map(ids.map((id) => {
    const o = mine.get(id) ?? 0, t = paid.get(id) ?? 0, s = total(o);
    return [id, { score: s, band: band(s), own: mine.has(id) && (t & ~o) === 0, with_provider: total(o | t), parts: LIST.map((p, i) => ({ key: p.key, label: p.label, from: has(o, i) ? "wedge" as const : has(t, i) ? "provider" as const : null })) }];
  }));
}

export interface Side { venues: number; average: number; green: number; amber: number; red: number; parts: Record<PartKey, number> }
export interface Standing { ours: Side & { own: number }; paid: Side | null }

const SUMS = `COUNT(*) AS venues, COALESCE(AVG(s), 0) AS average, COALESCE(SUM(s >= ${GREEN}), 0) AS green, COALESCE(SUM(s >= ${AMBER} AND s < ${GREEN}), 0) AS amber, COALESCE(SUM(s < ${AMBER}), 0) AS red, ${LIST.map((p, i) => `COALESCE(SUM((m >> ${i}) & 1), 0) AS ${p.key}`).join(", ")}`;
type Sums = Omit<Side, "parts"> & Record<PartKey, number>;
const side = (r: Sums): Side => ({ venues: r.venues, average: Math.round(r.average), green: r.green, amber: r.amber, red: r.red, parts: Object.fromEntries(LIST.map((p) => [p.key, r[p.key]])) as Record<PartKey, number> });

/** All of ours next to all of the provider's. Reads every venue, so callers keep the answer. */
export async function standing(env: Env): Promise<Standing> {
  const db = new D1Adapter(env.CORE_DB);
  const lic = env.LICENSED_DB && (await allowed(env, "provider_reference")) ? new D1Adapter(env.LICENSED_DB) : null;
  const [l, linked, paid] = await Promise.all([
    lists(env, db, null),
    lic ? lic.all<{ id: string; m: number }>(`SELECT k.wedge_id AS id, ${mask("theirs")} AS m FROM lic_clubs k WHERE k.linked = 1`) : [],
    lic ? lic.first<Sums>(`WITH theirs AS MATERIALIZED (SELECT ${mask("theirs")} AS m FROM lic_clubs k) SELECT ${SUMS} FROM (SELECT m, ${score("m")} AS s FROM theirs)`) : null,
  ]);
  const q = bind(`WITH p AS MATERIALIZED (SELECT json_extract(value,'$[0]') AS id, json_extract(value,'$[1]') AS m FROM json_each(?5)),
      mine AS MATERIALIZED (SELECT v.id, ${mask("ours")} AS m FROM venues v WHERE v.status = 'published')
    SELECT ${SUMS}, COALESCE(SUM(id NOT IN (SELECT mine.id FROM p JOIN mine ON mine.id = p.id WHERE p.m & ~mine.m)), 0) AS own FROM (SELECT id, m, ${score("m")} AS s FROM mine)`, l);
  const ours = (await db.first<Sums & { own: number }>(q.sql, [...q.params, JSON.stringify(linked.map((r) => [r.id, r.m]))]))!;
  return { ours: { ...side(ours), own: ours.own }, paid: paid ? side(paid) : null };
}

export interface Pick { band?: Band | ""; kind?: string; words?: string[]; country: string; up?: boolean; /** By name instead of by how complete it is. */ named?: boolean; /** Only these venues, or all but these. */ among?: { ids: string[]; not: boolean }; page: number; size: number }
/** Our venues by how complete they are, narrowed to a band, a kind of place or a few words. */
export async function inBand(env: Env, o: Pick) {
  const db = new D1Adapter(env.CORE_DB);
  const [from, to] = o.band === "green" ? [GREEN, 101] : o.band === "amber" ? [AMBER, GREEN] : o.band === "red" ? [0, AMBER] : [0, 101];
  const words = o.words ?? [];
  const q = bind(`WITH mine AS MATERIALIZED (SELECT v.id, v.normalised_name AS name, ${mask("ours")} AS m FROM venues v WHERE v.status = 'published' AND (?5 = '' OR v.country_code = ?5)
      AND (?8 = '' OR ${o.kind === "short_course" ? `EXISTS (SELECT 1 FROM (SELECT 1) LEFT JOIN venue_sorts s ON s.venue_id = v.id WHERE ${SHORT_SQL})` : "EXISTS (SELECT 1 FROM venue_sorts t WHERE t.venue_id = v.id AND t.kind = ?8)"})${words.map((_, i) => ` AND (v.normalised_name LIKE ?${i + 9} OR lower(v.locality) LIKE ?${i + 9})`).join("")}${o.among ? ` AND v.id ${o.among.not ? "NOT " : ""}IN (SELECT value FROM json_each(?${words.length + 9}))` : ""})
    SELECT id, COUNT(*) OVER () AS n FROM (SELECT id, name, ${score("m")} AS s FROM mine)
    WHERE s >= ${from} AND s < ${to} ORDER BY ${o.named ? "" : `s ${o.up ? "" : "DESC"}, `}name LIMIT ?6 OFFSET ?7`, await lists(env, db, null));
  const rows = await db.all<{ id: string; n: number }>(q.sql, [...q.params, o.country, o.size, (o.page - 1) * o.size, o.kind ?? "", ...words.map((w) => `%${w}%`), ...(o.among ? [JSON.stringify(o.among.ids)] : [])]);
  return { ids: rows.map((r) => r.id), total: rows[0]?.n ?? 0 };
}
