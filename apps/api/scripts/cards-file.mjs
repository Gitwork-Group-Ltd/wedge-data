/**
 * Turns yardage-hub's CSV files (ODbL) into SQL for the open_cards table in hub_osm. Only the Wedge ID crosses over.
 * node cards-file.mjs <their data folder> <venues.json> <maps.json> <out dir>
 * venues.json: [{id, name, lat, lon}]. maps.json: [{id, wedge_id}], the course maps already tied to a venue.
 */
import { mkdirSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { matchPlaces } from "@hub/matching";
import { grid, writeSql } from "./geo.mjs";

/** Plain CSV with quotes. Returns one object a row. */
export function readCsv(text) {
  const rows = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], row = rows.at(-1);
    if (quoted) { if (c === '"' && text[i + 1] === '"') { row[row.length - 1] += '"'; i++; } else if (c === '"') quoted = false; else row[row.length - 1] += c; }
    else if (c === '"') quoted = true;
    else if (c === ",") row.push("");
    else if (c === "\n") rows.push([""]);
    else if (c !== "\r") row[row.length - 1] += c;
  }
  const [head, ...body] = rows.filter((r) => r.length > 1);
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

const whole = (v, lo, hi) => { const n = Number(v); return v !== "" && v != null && Number.isInteger(n) && n >= lo && n <= hi ? n : null; };
/** Each hole gets its own number, once. A card that repeats or skips one has been read wrongly, or joins two nines, so its indexes say nothing. */
const indexes = (v) => (v.every((n) => n !== null) && new Set(v).size === v.length ? v : null);

/** One course's card, or null when nothing on it can be trusted. Lengths that don't add up to the printed total are left out. */
export function toOpenCard(holes, tees, lengths, ratings) {
  const n = holes.length;
  if (![9, 18].includes(n) || holes.some((h, i) => Number(h.number) !== i + 1)) return null;
  const par = holes.map((h) => whole(h.par, 3, 6));
  if (par.some((p) => p === null)) return null;
  const list = [];
  for (const t of tees) {
    const own = lengths.filter((l) => l.tee_key === t.tee_key).sort((a, b) => a.hole_number - b.hole_number);
    const yards = own.map((l) => whole(l.yards, 25, 900));
    if (own.length !== n || own.some((l, i) => Number(l.hole_number) !== i + 1) || yards.some((y) => y === null)) continue;
    const sum = yards.reduce((a, b) => a + b, 0), printed = whole(t.total_yardage, 1, 20000);
    // Printed totals are often a few yards out. Further than that, a hole has been misread.
    if (printed !== null && Math.abs(sum - printed) > 20) continue;
    const pars = Object.fromEntries(own.flatMap((l, i) => { const p = whole(l.par, 3, 6); return p !== null && p !== par[i] ? [[i + 1, p]] : []; }));
    const rated = ratings.filter((r) => r.tee_key === t.tee_key).flatMap((r) => {
      const rating = Number(r.rating), slope = whole(r.slope, 55, 155);
      const ok = r.rating !== "" && rating >= 20 && rating <= 85;
      return ok || slope !== null ? [{ who: r.gender === "M" ? "men" : r.gender === "F" ? "women" : null, rating: ok ? rating : null, slope }] : [];
    });
    list.push({ name: t.name || t.tee_key, yards: sum, lengths: yards, ...(Object.keys(pars).length ? { pars } : {}), ratings: rated });
  }
  if (!list.length) return null;
  const parW = holes.map((h, i) => whole(h.women_par, 3, 6) ?? par[i]), siW = indexes(holes.map((h) => whole(h.women_handicap, 1, 18)));
  return {
    par, si: indexes(holes.map((h) => whole(h.handicap, 1, 18))), ...(parW.some((p, i) => p !== par[i]) ? { par_w: parW } : {}), ...(siW ? { si_w: siW } : {}),
    tees: list.sort((a, b) => b.yards - a.yards),
  };
}

export const COLS = ["id", "wedge_id", "map_id", "name", "club", "latitude", "longitude", "holes", "par", "card_json", "data_date"];

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [dir, venuesFile, mapsFile, out] = process.argv.slice(2);
  const near = grid(JSON.parse(readFileSync(venuesFile, "utf8"))), maps = new Map(JSON.parse(readFileSync(mapsFile, "utf8")).map((m) => [m.id, m.wedge_id]));
  const date = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")).snapshot;
  const stats = { cards: 0, tees: 0, left_out: 0, by_map: 0, by_name: 0, loose: 0, no_indexes: 0 }, rows = [];
  for (const country of readdirSync(dir).filter((d) => !d.includes("."))) for (const state of readdirSync(join(dir, country))) {
    const read = (f) => { const p = join(dir, country, state, `${f}.csv`); return existsSync(p) ? readCsv(readFileSync(p, "utf8")) : []; };
    const by = (list) => Map.groupBy(list, (r) => r.course_id);
    const courses = read("courses"), all = new Map(courses.map((c) => [c.id, c]));
    const [holes, tees, lengths, ratings] = ["holes", "tees", "tee_holes", "tee_ratings"].map((f) => by(read(f)));
    for (const c of courses) {
      if (!lengths.has(c.id) || c.status !== "active" || !["course", "par3"].includes(c.kind)) continue;
      const card = toOpenCard((holes.get(c.id) ?? []).sort((a, b) => a.number - b.number), tees.get(c.id) ?? [], lengths.get(c.id), ratings.get(c.id) ?? []);
      const facility = all.get(c.facility_id)?.name, club = c.club_name || facility || null, name = c.name || club;
      if (!card || !name) { stats.left_out++; continue; }
      const at = { lat: Number(c.lat), lon: Number(c.lon) };
      const mapped = maps.get(c.osm_id) ?? null;
      const named = mapped ? null : near(at.lat, at.lon).flatMap((v) => [name, club].filter(Boolean).map((n) => ({ v, m: matchPlaces({ name: n, ...at }, v) }))).filter((x) => x.m.verdict === "same").sort((a, b) => b.m.score - a.m.score)[0]?.v.id ?? null;
      stats.cards++; stats.tees += card.tees.length; stats[mapped ? "by_map" : named ? "by_name" : "loose"]++; if (!card.si) stats.no_indexes++;
      rows.push({ id: c.id, wedge_id: mapped ?? named, map_id: c.osm_id || null, name, club: club === name ? null : club, latitude: at.lat, longitude: at.lon, holes: card.par.length, par: card.par.reduce((a, b) => a + b, 0), card_json: JSON.stringify(card), data_date: date });
    }
  }
  mkdirSync(out, { recursive: true });
  const r = writeSql(join(out, "1-cards"), "open_cards", COLS, rows);
  console.log(stats, "files", r.files.length, "too big", r.skipped);
}
