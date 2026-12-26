/** Looks over a list of venues for likely repeats and values that can't be right. Reads only. node tidy-check.mjs <venues.json> */
import { readFileSync } from "node:fs";
import { distanceM, matchPlaces } from "@hub/matching";
import { grid } from "./geo.mjs";
const j = JSON.parse(readFileSync(process.argv[2], "utf8")), all = j[0]?.results ?? j, near = grid(all);
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return null; } };
const show = (v) => `${v.id.slice(-6)} ${v.name} (${v.locality ?? "?"}, ${v.cc}, ${v.kind ?? "not sorted"}${v.part_of ? ", part" : ""})`;
const pairs = [];
for (const v of all) for (const o of v.lat == null ? [] : near(v.lat, v.lon)) if (o.id > v.id) {
  const m = distanceM(v, o); if (m > 2500) continue;
  const same = matchPlaces(v, o).verdict, site = host(v.website) && host(v.website) === host(o.website);
  if ((same === "same" || (site && m < 1500)) && v.part_of !== o.id && o.part_of !== v.id) pairs.push({ v, o, m: Math.round(m), same, site });
}
const bad = {
  "no pin": all.filter((v) => v.lat == null), "no country": all.filter((v) => !v.cc), "bad website": all.filter((v) => v.website && !host(v.website)),
  "odd phone": all.filter((v) => v.phone && (v.phone.replace(/\D/g, "").length < 7 || v.phone.replace(/\D/g, "").length > 15)),
  "all capitals": all.filter((v) => /[A-Z]{6}/.test(v.name) && v.name === v.name.toUpperCase()), "very short name": all.filter((v) => v.name.length < 5), "odd characters": all.filter((v) => /[\uFFFD<>{}|\\]|Ã|&amp;|http/.test(v.name)),
};
console.log("venues", all.length, "likely repeats", pairs.length, "both same name", pairs.filter((p) => p.same === "same").length);
for (const p of pairs) console.log(` ${p.m} m ${p.same}${p.site ? " same site" : ""}: ${show(p.v)} | ${show(p.o)}`);
for (const [k, l] of Object.entries(bad)) console.log(k, l.length, l.slice(0, 8).map((v) => k === "odd phone" ? `${v.name}: ${v.phone}` : k === "bad website" ? v.website : v.name).join("; "));
