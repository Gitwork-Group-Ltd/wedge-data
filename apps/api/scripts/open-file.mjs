/**
 * Turns open government and community lists of golf venues into files the hub's Upload button takes.
 *   npx tsx scripts/open-file.mjs france dataes.json out.json 2026-12-23
 *   npx tsx scripts/open-file.mjs finland lipas.json out.json 2026-12-23
 *   npx tsx scripts/open-file.mjs wikidata sparql.json out.json 2026-12-23 venues.jsonl
 * The date is the day the list was downloaded. Where each list comes from is in its SOURCES entry.
 * Only what a list says is claimed. Anything unclear is left out and counted, never guessed.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { distanceM, matchPlaces } from "@hub/matching";
import { choose, phone, website } from "./venues-file.mjs";

const open = { kind: "open_data", can_store: true, can_redistribute: true, can_use_with_ai: true, share_alike: false, max_cache_days: null };
export const SOURCES = {
  france: { ...open, name: "Data ES (France)", licence: "Licence Ouverte 2.0", terms_url: "https://github.com/etalab/licence-ouverte/blob/master/LO.md", attribution: "Ministère chargé des Sports, Data ES", notes: "France's national list of sports facilities. Gives courses, practice areas and the year each opened." },
  finland: { ...open, name: "LIPAS (Finland)", licence: "CC BY 4.0", terms_url: "https://www.jyu.fi/en/lipas-sport-facility-gis-database", attribution: "LIPAS, University of Jyväskylä, lipas.fi", notes: "Finland's national list of sports facilities. Gives holes, practice areas and the year each opened." },
  wikidata: { ...open, name: "Wikidata", licence: "CC0 1.0", terms_url: "https://www.wikidata.org/wiki/Wikidata:Licensing", attribution: "Wikidata", notes: "Opening years, designers and websites. Written by volunteers, so only used for venues another list also has." },
};
const URLS = {
  france: "https://equipements.sports.gouv.fr/explore/dataset/data-es/",
  finland: "https://www.lipas.fi/",
  wikidata: "https://query.wikidata.org/",
};
const TITLE = { france: "Golf venues in France, Data ES", finland: "Golf venues in Finland, LIPAS", wikidata: "Golf course facts, Wikidata" };

const SMALL = /(?<=[\s'’-])(De|Du|Des|D|La|Le|Les|L|Et|Sur|Sous|En|Aux?)(?=[\s'’-])/g;
/** Capitals throughout are a form-filling habit, not a name. */
export const tidy = (s) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  if (!/\p{L}{4}/u.test(t) || t !== t.toUpperCase()) return t;
  return t.toLowerCase().replace(/(^|[\s\-'’/(])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(SMALL, (w) => w.toLowerCase());
};
const thisYear = new Date().getUTCFullYear();
const year = (v) => { const y = Number(String(v ?? "").slice(0, 4)); return Number.isInteger(y) && y >= 1400 && y <= thisYear ? y : null; };
const row = (system, value, v) => ({ id: { system, value: String(value) }, values: Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null && x !== undefined && x !== "" && String(x).length <= 300)) });
const at = (n) => Number(Number(n).toFixed(6));

/** One line per course or practice area, so a venue is put back together from its lines. */
export function france(lines, out) {
  const sites = new Map();
  for (const l of lines) sites.set(l.inst_numero, [...(sites.get(l.inst_numero) ?? []), l]);
  return [...sites].flatMap(([id, all]) => {
    const live = all.filter((l) => l.inst_hs_bool !== "Oui");
    const [full, nine] = ["1202", "1204"].map((c) => live.filter((l) => l.equip_type_code === c));
    const courses = [...full, ...nine];
    if (!courses.length) return out("no 9 or 18 hole course");
    const s = courses[0];
    const [lat, lon] = [s.equip_coordonnees?.lat, s.equip_coordonnees?.lon];
    if (!s.inst_nom || lat == null || lon == null) return out("no name or place");
    // Three or more lines are often the same nines counted in different pairs, so no total is claimed.
    const holes = courses.length <= 2 ? full.length * 18 + nine.length * 9 : null;
    const years = courses.map((l) => year(l.equip_service_date)).filter(Boolean);
    return [row("data_es", id, {
      name: tidy(s.inst_nom), country_code: "FR", latitude: at(lat), longitude: at(lon), address: tidy(s.inst_adresse), locality: s.new_name, region: s.reg_nom, postcode: s.inst_cp,
      website: website(courses.map((l) => l.equip_url).find(Boolean)), holes_total: holes, opened_year: years.length ? Math.min(...years) : null, driving_range: live.some((l) => l.equip_type_code === "1205") ? "yes" : null,
    })];
  });
}

export function finland(lines, out) {
  return lines.flatMap((l) => {
    const p = l.location?.coordinates?.wgs84;
    if (l.type?.name !== "Golf course") return out("a training area");
    if (!l.name || !p) return out("no name or place");
    const holes = l.properties?.holesCount;
    return [row("lipas", l.sportsPlaceId, {
      name: l.name.trim(), country_code: "FI", latitude: at(p.lat), longitude: at(p.lon), address: l.location.address, locality: l.location.city?.name, postcode: l.location.postalCode,
      website: website(/^https?:/.test(l.www ?? "") ? l.www : `https://${l.www ?? ""}`), phone: phone(l.phoneNumber, "FI"), holes_total: Number.isInteger(holes) && holes > 0 ? holes : null, opened_year: year(l.constructionYear), driving_range: l.properties?.range ? "yes" : null,
    })];
  });
}

/** `known` is the worldwide venue list. A course only Wikidata has heard of may have closed years ago. */
export function wikidata(answer, out, known) {
  const grid = new Map();
  const cell = (la, lo) => `${Math.floor(la * 20)},${Math.floor(lo * 20)}`;
  for (const k of known) grid.set(cell(k.lat, k.lon), [...(grid.get(cell(k.lat, k.lon)) ?? []), k]);
  const items = new Map();
  for (const b of answer.results.bindings) {
    const it = items.get(b.i.value) ?? {};
    for (const [k, v] of Object.entries(b)) (it[k] ??= new Set()).add(v.value);
    items.set(b.i.value, it);
  }
  const only = (s) => (s?.size === 1 ? [...s][0] : null);
  return [...items].flatMap(([url, it]) => {
    const id = url.split("/").pop();
    const [name, cc, coord] = [only(it.iLabel), only(it.cc), only(it.coord)];
    if (it.end) return out("closed");
    if (!name || /^Q\d+$/.test(name) || !cc || !coord) return out("no single name, country and place");
    const m = /^Point\((\S+) (\S+)\)$/.exec(coord);
    if (!m) return out("no single name, country and place");
    const [lon, lat] = [Number(m[1]), Number(m[2])];
    const near = [-0.05, 0, 0.05].flatMap((a) => [-0.05, 0, 0.05].flatMap((b) => grid.get(cell(lat + a, lon + b)) ?? []));
    if (!near.some((k) => distanceM({ lat, lon }, k) < 3000 && matchPlaces({ name, lat, lon }, k).verdict === "same")) return out("not on the worldwide list");
    const people = [...(it.archLabel ?? [])].filter((a) => !/^Q\d+$/.test(a)).sort();
    const facts = { website: website(only(it.web)), opened_year: year(only(it.open) ?? only(it.start)), designer: people.join(", ") || null };
    return [{ ...row("wikidata", id, { name, country_code: cc, latitude: at(lat), longitude: at(lon), ...facts }), only_known: true }];
  });
}

export function openFile(which, raw, day, known = []) {
  const left = {};
  const out = (why) => { left[why] = (left[why] ?? 0) + 1; return []; };
  const rows = { france, finland, wikidata }[which](raw, out, known);
  const source = { ...SOURCES[which], date_checked: day };
  return { file: { hub_file: 1, title: TITLE[which], sources: [source], venues: [{ source: source.name, title: TITLE[which], url: URLS[which], fetched_at: `${day}T00:00:00Z`, rows }] }, left };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [which, src, dst, day, venues] = process.argv.slice(2);
  if (!SOURCES[which] || !/^\d{4}-\d\d-\d\d$/.test(day ?? "")) throw new Error("Usage: open-file.mjs france|finland|wikidata <in> <out> <day> [venues.jsonl]");
  const known = venues ? choose(readFileSync(venues, "utf8").trim().split("\n").map((l) => JSON.parse(l))).kept : [];
  const { file, left } = openFile(which, JSON.parse(readFileSync(src, "utf8")), day, known);
  writeFileSync(dst, JSON.stringify(file));
  const rows = file.venues[0].rows;
  const has = (f) => rows.filter((r) => f in r.values).length;
  console.log(`${which}: ${rows.length} venues. Holes ${has("holes_total")}, opened ${has("opened_year")}, designer ${has("designer")}, website ${has("website")}. Left out:`, left);
}
