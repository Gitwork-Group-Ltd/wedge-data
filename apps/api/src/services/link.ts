/**
 * When we publish a venue of our own, the provider's club and the course map for the same place move
 * under its Wedge ID. That's how the provider is phased out: club by club, our record takes the lead.
 * Only a clear match moves. A doubtful one is noted for a person, and no provider value is copied.
 */
import { matchPlaces } from "@hub/matching";
import type { Env } from "../env.js";
import { D1Adapter } from "../lib/db.js";
import { allowed } from "./layered.js";

export interface NewVenue { id: string; name: string; english?: string | null; lat: number; lon: number }

/** Everything a new venue of ours should be tied to: the provider's club, then its course map. */
export async function linkNew(env: Env, venues: NewVenue[]): Promise<void> {
  await linkProvider(env, venues);
  await linkMaps(env, venues);
}

/** Gives a new venue the course map that's plainly its own, for the many places no provider's list covers. Only the id crosses over. */
export async function linkMaps(env: Env, venues: NewVenue[]): Promise<number> {
  if (!venues.length || !(await allowed(env, "osm"))) return 0;
  const osm = new D1Adapter(env.OSM_DB);
  const near = await osm.all<{ row: number; id: string; name: string; lat: number; lon: number }>(
    `SELECT j.key AS row, c.id, c.name, c.latitude AS lat, c.longitude AS lon FROM json_each(?) j CROSS JOIN osm_courses c INDEXED BY osm_courses_loose
     WHERE c.wedge_id IS NULL AND c.name IS NOT NULL AND c.latitude BETWEEN json_extract(j.value,'$[0]') - 0.018 AND json_extract(j.value,'$[0]') + 0.018 AND c.longitude BETWEEN json_extract(j.value,'$[1]') - 0.03 AND json_extract(j.value,'$[1]') + 0.03`,
    [JSON.stringify(venues.map((v) => [v.lat, v.lon]))],
  );
  const taken = new Set<string>();
  const same = near.map((c) => ({ c, v: venues[c.row]!, m: matchPlaces(venues[c.row]!, c) })).filter((p) => p.m.verdict === "same").sort((a, b) => b.m.score - a.m.score)
    .filter((p) => !taken.has(p.c.id) && taken.add(p.c.id)).map((p) => ({ map: p.c.id, now: p.v.id }));
  if (same.length) await osm.run("UPDATE osm_courses SET wedge_id = json_extract(j.value,'$.now'), link_reason = 'Same name, same place' FROM json_each(?) j WHERE osm_courses.id = json_extract(j.value,'$.map') AND wedge_id IS NULL", [JSON.stringify(same)]);
  return same.length;
}

export async function linkProvider(env: Env, venues: NewVenue[]): Promise<number> {
  if (!venues.length || !env.LICENSED_DB || !(await allowed(env, "provider_reference"))) return 0;
  const lic = new D1Adapter(env.LICENSED_DB);
  const near = await lic.all<{ row: number; id: string; wedge_id: string; name: string; lat: number; lon: number; country_code: string | null; maybe_id: string | null }>(
    `SELECT j.key AS row, c.id, c.wedge_id, c.name, c.latitude AS lat, c.longitude AS lon, c.country_code, c.maybe_id FROM json_each(?) j CROSS JOIN lic_clubs c INDEXED BY lic_clubs_place
     WHERE c.linked = 0 AND c.latitude BETWEEN json_extract(j.value,'$[0]') - 0.03 AND json_extract(j.value,'$[0]') + 0.03 AND c.longitude BETWEEN json_extract(j.value,'$[1]') - 0.06 AND json_extract(j.value,'$[1]') + 0.06`,
    [JSON.stringify(venues.map((v) => [v.lat, v.lon]))],
  );
  const pairs = near.map((c) => ({ c, v: venues[c.row]!, m: matchPlaces(venues[c.row]!, c) })).filter((p) => p.m.verdict !== "different").sort((a, b) => b.m.score - a.m.score);
  const same: { club: string; was: string; now: string; cc: string | null }[] = [];
  const maybe: { club: string; now: string }[] = [];
  const [clubs, taken] = [new Set<string>(), new Set<string>()];
  for (const { c, v, m } of pairs) {
    if (m.verdict !== "same" || clubs.has(c.id) || taken.has(v.id)) continue;
    clubs.add(c.id); taken.add(v.id);
    same.push({ club: c.id, was: c.wedge_id, now: v.id, cc: c.country_code });
  }
  for (const { c, v } of pairs) {
    if (clubs.has(c.id) || c.maybe_id) continue;
    clubs.add(c.id);
    maybe.push({ club: c.id, now: v.id });
  }
  const g = (k: string) => `json_extract(j.value,'$.${k}')`;
  if (same.length) {
    // The map first: if the next step fails, the club is still unmatched and can be tried again.
    await new D1Adapter(env.OSM_DB).run(`UPDATE osm_courses SET wedge_id = ${g("now")} FROM json_each(?) j WHERE osm_courses.wedge_id = ${g("was")}`, [JSON.stringify(same)]);
    const less = JSON.stringify(same.flatMap((s) => (s.cc ? [`country:${s.cc}`] : [])));
    await lic.batch([
      { sql: `UPDATE lic_clubs SET wedge_id = ${g("now")}, linked = 1, maybe_id = NULL FROM json_each(?) j WHERE lic_clubs.id = ${g("club")} AND linked = 0`, params: [JSON.stringify(same)] },
      { sql: "UPDATE lic_totals SET n = n + ? WHERE k = 'linked'", params: [same.length] },
      { sql: "UPDATE lic_totals SET n = MAX(0, n - (SELECT COUNT(*) FROM json_each(?) j WHERE j.value = lic_totals.k)) WHERE k IN (SELECT value FROM json_each(?))", params: [less, less] },
    ]);
  }
  if (maybe.length) await lic.run(`UPDATE lic_clubs SET maybe_id = ${g("now")} FROM json_each(?) j WHERE lic_clubs.id = ${g("club")} AND linked = 0`, [JSON.stringify(maybe)]);
  return same.length;
}
