/**
 * Turns course requests (already downloaded, kept out of Git) into SQL for hub_core. Keeps a name, a country and
 * a count, and nothing else a person typed. Where they said it was only helps to tell two clubs apart here.
 *
 * Build with esbuild, then: node requests-file.mjs <requests.jsonl> <venues.json> <provider dir or -> <loaded countries GB,IE> <out prefix>
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { keyWords } from "@hub/matching";
import { cleanRequest, pickMatch } from "../src/services/requests.ts";
import { countryCode, writeSql } from "./geo.mjs";
import { wedgeId } from "./provider-file.mjs";

const [, , file, venuesFile, dir, loaded, out] = process.argv;
const have = new Set(loaded.split(","));
const all = JSON.parse(readFileSync(venuesFile, "utf8")).map((v) => ({ id: v.id, name: v.name, locality: v.locality ?? null, country: v.country_code ?? v.cc ?? null, held: true }));
const byId = new Map(all.map((v) => [v.id, v]));
if (dir !== "-") for (const sub of ["clubs", "ukie"]) if (existsSync(join(dir, sub))) for (const f of readdirSync(join(dir, sub)).filter((x) => x.endsWith(".json"))) for (const c of JSON.parse(readFileSync(join(dir, sub, f), "utf8")).clubs) {
  const country = countryCode(c.country, c.country2), id = wedgeId(c.clubID);
  const mine = byId.get(id);
  if (mine) Object.assign(mine, { country, locality: c.city || null });
  // Countries already loaded came in with the venues, some under our own ids.
  else if (!have.has(country)) { const v = { id, name: c.clubName, locality: c.city || null, country, held: false }; byId.set(id, v); all.push(v); }
}
const bits = (n) => keyWords(n).flatMap((w) => (w.length < 4 ? [w] : Array.from({ length: w.length - 2 }, (_, i) => w.slice(i, i + 3))));
const index = new Map();
all.forEach((v, i) => { for (const b of new Set(bits(v.name))) for (const k of [`${v.country}|${b}`, `|${b}`]) { const l = index.get(k); if (l) l.push(i); else index.set(k, [i]); } });
const candidates = (name, country) => {
  const hits = new Map();
  for (const b of new Set(bits(name))) for (const i of index.get(`${country ?? ""}|${b}`) ?? []) hits.set(i, (hits.get(i) ?? 0) + 1);
  return [...hits].sort((a, b) => b[1] - a[1]).slice(0, 120).map(([i]) => all[i]);
};

const rows = new Map();
let left = 0;
for (const line of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
  const r = JSON.parse(line);
  if (r.status === "ADDED" || r.status === "REJECTED") continue;
  const c = await cleanRequest({ name: r.name, country: r.country });
  if (!c) { left++; continue; }
  const x = rows.get(c.ref) ?? { ...c, count: 0, last: "", first: "9", places: [] };
  x.count++; if (r.created > x.last) x.last = r.created; if (r.created < x.first) x.first = r.created; if (r.place) x.places.push(r.place);
  rows.set(c.ref, x);
}
const now = new Date().toISOString(), tally = {};
const sql = [...rows.values()].map((r) => {
  const list = candidates(r.name, r.country), m = pickMatch(r.name, r.country, r.places.join(" ") || null, list);
  const found = !m ? "none" : !m.sure ? "maybe" : list.find((v) => v.id === m.id).held ? "held" : "provider";
  tally[found] = (tally[found] ?? 0) + 1;
  return { id: `req-${r.ref.slice(0, 24)}`, external_ref: r.ref, requested_name: r.name, normalised_name: r.n, country_code: r.country, demand_count: r.count, first_requested_at: r.first, last_requested_at: r.last, found, venue_id: m?.id ?? null, looked_at: now, created_at: now, updated_at: now };
});
writeSql(out, "course_requests", Object.keys(sql[0]), sql);
console.log({ kept: sql.length, asks: sql.reduce((n, r) => n + r.demand_count, 0), left_out: left, ...tally });
