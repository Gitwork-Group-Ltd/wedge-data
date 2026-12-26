/**
 * How far our own data has come, country by country, against the provider it's replacing, and so
 * when it can be switched off. Counts only: no provider name or value leaves its own database.
 */
import type { Env } from "../env.js";
import { D1Adapter } from "../lib/db.js";
import { nowIso } from "../lib/ids.js";
import { allowed, osmTotals } from "./layered.js";
import { PARTS, standing, type Standing } from "./richness.js";

/** The provider's side, and how much of it we could already do without. */
export interface Against {
  clubs: number; matched: number;
  cards: number; own_cards: number;
  /** Clubs it gives green positions for, and how many of those OpenStreetMap also has greens for. */
  green_clubs: number; mapped: number;
}
export interface CountryCoverage extends Against { code: string; venues: number; holes: number; websites: number; history: number }
export interface Coverage { at: string; countries: CountryCoverage[]; maps: number; /** Scorecards under the map's open licence, whether or not we have the club yet. */ open_cards: number; days: (Against & { day: string })[]; standing: Standing; parts: typeof PARTS; progress: { day: string; ours: number; paid: number | null; own: number; average: number }[] }

/** Working it out reads every venue on both sides, so it's kept for six hours. */
const FRESH_MS = 6 * 3_600_000;
const NONE: Against = { clubs: 0, matched: 0, cards: 0, own_cards: 0, green_clubs: 0, mapped: 0 };
const DAY = "coverage-day:";
const RICH = "standing-day:";

export async function coverage(env: Env): Promise<Coverage> {
  const db = new D1Adapter(env.CORE_DB);
  const provider = !!env.LICENSED_DB && (await allowed(env, "provider_reference"));
  // Blocking the provider has to take effect at once, so the kept answer is only for the state it was worked out in.
  const key = `coverage3:${provider ? "with" : "without"}`;
  const kept = await db.first<{ json: string; at: string }>("SELECT json, at FROM kept_answers WHERE k = ?", [key]);
  // Yesterday's answer never does for today, however recent: today's line in the history still has to be written.
  if (kept && Date.now() - Date.parse(kept.at) < FRESH_MS && kept.at.slice(0, 10) === nowIso().slice(0, 10)) return JSON.parse(kept.json) as Coverage;

  // Only a map with at least nine greens on it could stand in for the provider's.
  const maps = provider && (await allowed(env, "osm")) ? (await new D1Adapter(env.OSM_DB).all<{ w: string }>("SELECT DISTINCT wedge_id AS w FROM osm_courses WHERE greens >= 9 AND wedge_id IS NOT NULL")).map((r) => r.w) : [];
  const [ours, own, theirs, osm] = await Promise.all([
    db.all<{ code: string; venues: number; holes: number; websites: number; history: number }>(
      `SELECT country_code AS code, COUNT(*) AS venues, COUNT(holes_total) AS holes, COUNT(website) AS websites, SUM(opened_year IS NOT NULL OR designer IS NOT NULL) AS history
       FROM venues WHERE status = 'published' AND country_code IS NOT NULL GROUP BY country_code`),
    db.all<{ code: string; own_cards: number }>("SELECT v.country_code AS code, COUNT(c.par_total) AS own_cards FROM courses c JOIN venues v ON v.id = c.venue_id WHERE c.status = 'published' AND v.country_code IS NOT NULL GROUP BY v.country_code"),
    provider ? new D1Adapter(env.LICENSED_DB!).all<{ code: string } & Omit<Against, "own_cards">>(
      `SELECT code, COUNT(*) AS clubs, SUM(linked) AS matched, COALESCE(SUM(cards), 0) AS cards, COALESCE(SUM(greens), 0) AS green_clubs, COALESCE(SUM(greens AND map), 0) AS mapped FROM (
         SELECT c.country_code AS code, c.linked, (SELECT SUM(has_card) FROM lic_courses x WHERE x.club_id = c.id) AS cards, (SELECT MAX(greens > 0) FROM lic_courses x WHERE x.club_id = c.id) AS greens,
           c.wedge_id IN (SELECT value FROM json_each(?)) AS map
         FROM lic_clubs c WHERE c.country_code IS NOT NULL) GROUP BY code`, [JSON.stringify(maps)]) : [],
    osmTotals(env),
  ]);
  const by = new Map<string, CountryCoverage>();
  const at = (code: string) => { const c = by.get(code) ?? { code, venues: 0, holes: 0, websites: 0, history: 0, ...NONE }; by.set(code, c); return c; };
  for (const list of [ours, own, theirs]) for (const { code, ...n } of list) Object.assign(at(code), n);
  const countries = [...by.values()].sort((a, b) => Math.max(b.venues, b.clubs) - Math.max(a.venues, a.clubs) || (a.code < b.code ? -1 : 1));

  const now = nowIso();
  let days: Coverage["days"] = [];
  if (provider) {
    const sum = Object.fromEntries(Object.keys(NONE).map((k) => [k, countries.reduce((t, c) => t + c[k as keyof Against], 0)])) as unknown as Against;
    await keep(db, `${DAY}${now.slice(0, 10)}`, JSON.stringify(sum), now);
    days = (await db.all<{ k: string; json: string }>("SELECT k, json FROM (SELECT k, json FROM kept_answers WHERE k >= ? AND k < ? ORDER BY k DESC LIMIT 180) ORDER BY k", [DAY, `${DAY}~`])).map((r) => ({ day: r.k.slice(DAY.length), ...(JSON.parse(r.json) as Against) }));
  }
  const today = await standing(env);
  await keep(db, `${RICH}${now.slice(0, 10)}`, JSON.stringify({ ours: today.ours.venues, paid: today.paid?.venues ?? null, own: today.ours.own, average: today.ours.average }), now);
  const progress = (await db.all<{ k: string; json: string }>("SELECT k, json FROM (SELECT k, json FROM kept_answers WHERE k >= ? AND k < ? ORDER BY k DESC LIMIT 180) ORDER BY k", [RICH, `${RICH}~`])).map((r) => ({ day: r.k.slice(RICH.length), ...(JSON.parse(r.json) as Omit<Coverage["progress"][number], "day">) }));
  const out: Coverage = { at: now, countries, maps: osm.courses ?? 0, open_cards: osm.cards ?? 0, days, standing: today, parts: PARTS, progress };
  await keep(db, key, JSON.stringify(out), now);
  return out;
}

const keep = (db: D1Adapter, k: string, json: string, at: string) =>
  db.run("INSERT INTO kept_answers (k, json, at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET json = excluded.json, at = excluded.at", [k, json, at]);

/** One line a day, whether or not anyone opens the page. True when it did the work. */
export async function noteCoverage(env: Env): Promise<boolean> {
  if (await new D1Adapter(env.CORE_DB).first("SELECT 1 AS x FROM kept_answers WHERE k = ?", [`${DAY}${nowIso().slice(0, 10)}`])) return false;
  if (!env.LICENSED_DB || !(await allowed(env, "provider_reference"))) return false;
  await coverage(env);
  return true;
}
