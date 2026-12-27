/**
 * Ties mapped courses (made by tools/osm) to Wedge IDs and writes SQL for hub_osm. Only the id crosses over.
 * node osm-file.mjs <courses.jsonl> <venues.json> <out dir> <data date>
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { distanceM, matchPlaces, nameScore } from "@hub/matching";
import { decodeLine, grid, inside, writeSql } from "./geo.mjs";

/** The venue a mapped course belongs to: inside its outline, or a clear match on name and place. */
export function linkCourse(c, near) {
  const rings = (c.shapes.edge ?? []).map(decodeLine);
  const all = near(c.lat, c.lon).map((v) => ({ v, m: distanceM(c, v), in: rings.some((r) => inside([v.lat, v.lon], r)), name: c.name && v.name ? Math.max(...[c.name, ...(c.alt ?? [])].map((n) => nameScore(n, v.name))) : null }));
  const within = all.filter((x) => x.in);
  const named = all.filter((x) => x.m < 3000 && x.name !== null && (x.name >= 0.8 || (x.in && x.name >= 0.45))).sort((a, b) => b.name - a.name || a.m - b.m)[0];
  if (named && (named.in || matchPlaces({ name: named.v.name, lat: c.lat, lon: c.lon }, named.v).verdict === "same" || named.m < 2000)) return { id: named.v.id, reason: `${named.in ? "Inside the outline" : `${Math.round(named.m)} m away`}, names ${Math.round(named.name * 100)}% alike` };
  // The only venue on the land, when the map gives no name to argue with.
  if (!c.name && within.length === 1) return { id: within[0].v.id, reason: "The only venue inside the outline" };
  return null;
}

export const COLS = ["id", "wedge_id", "link_reason", "name", "country_code", "latitude", "longitude", "grade", "holes", "holes_par", "holes_si", "greens", "tees", "holes_json", "shapes_json", "data_date"];
/** Two statements, because D1 joins five SELECTs at most. */
export const TOTALS_SQL = `DELETE FROM osm_totals;
INSERT INTO osm_totals SELECT 'courses', COUNT(*) FROM osm_courses UNION ALL SELECT 'linked', COUNT(wedge_id) FROM osm_courses UNION ALL SELECT 'full', SUM(grade IN ('A','B')) FROM osm_courses UNION ALL SELECT 'holes', SUM(holes) FROM osm_courses UNION ALL SELECT 'greens', SUM(greens) FROM osm_courses;
INSERT INTO osm_totals SELECT 'cards', COUNT(*) FROM open_cards;
`;

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [file, venuesFile, out, date] = process.argv.slice(2);
  const near = grid(JSON.parse(readFileSync(venuesFile, "utf8")));
  const stats = { courses: 0, linked: 0, linked_with_holes: 0, dropped_empty: 0 };
  const rows = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    const c = JSON.parse(line), link = linkCourse(c, near);
    // An outline with nothing in it and no venue to belong to is no use to anyone.
    if (!link && c.grade === "D") { stats.dropped_empty++; continue; }
    if (link) { stats.linked++; if (c.holes >= 9) stats.linked_with_holes++; }
    rows.push({ id: c.id, wedge_id: link?.id ?? null, link_reason: link?.reason ?? null, name: c.name ?? null, country_code: null, latitude: c.lat, longitude: c.lon, grade: c.grade, holes: c.holes, holes_par: c.holes_par, holes_si: c.holes_si, greens: c.greens, tees: c.tees, holes_json: JSON.stringify(c.holes_list), shapes_json: JSON.stringify(c.shapes), data_date: date });
  }
  stats.courses = rows.length;
  mkdirSync(out, { recursive: true });
  const r = writeSql(join(out, "1-courses"), "osm_courses", COLS, rows);
  writeFileSync(join(out, "9-totals.sql"), TOTALS_SQL);
  console.log(stats, "files", r.files.length + 1, "too big", r.skipped);
}
