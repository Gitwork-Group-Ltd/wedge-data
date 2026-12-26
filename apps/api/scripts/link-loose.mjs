/** Finds venues for course maps that were loaded before we published the venue. node link-loose.mjs <maps.json> <venues.json> */
import { readFileSync } from "node:fs";
import { matchPlaces } from "@hub/matching";
import { grid } from "./geo.mjs";
const [maps, venues] = process.argv.slice(2, 4).map((f) => { const j = JSON.parse(readFileSync(f, "utf8")); return j[0]?.results ?? j; });
const near = grid(venues), q = (s) => `'${s.replaceAll("'", "''")}'`;
for (const c of maps) {
  const best = near(c.lat, c.lon).map((v) => ({ v, m: matchPlaces(v, c) })).filter((x) => x.m.verdict === "same").sort((a, b) => b.m.score - a.m.score)[0];
  if (best) console.log(`UPDATE osm_courses SET wedge_id = ${q(best.v.id)}, link_reason = 'Same name, same place' WHERE id = ${q(c.id)} AND wedge_id IS NULL;`);
}
