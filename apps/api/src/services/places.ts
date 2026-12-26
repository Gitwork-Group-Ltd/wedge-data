/**
 * What a venue's surroundings say about it: the weather through the year, height above sea level, the kitchen's
 * hygiene rating, and what's nearby. Also product recalls. All of it is kept by map square and looked up when asked for.
 */
import { distanceM, keyWords, similarity } from "@hub/matching";
import { monthsInWords, yearOfGolf, type MonthIn } from "@hub/scoring";
import type { SqlDb } from "../lib/db.js";
import { badRequest, notFound } from "../lib/errors.js";
import { nowIso } from "../lib/ids.js";
import { get } from "./fetcher.js";
import { groundsAt } from "./grounds.js";

export const CLIMATE = "NASA POWER climate averages", HEIGHT = "Copernicus ground height", HYGIENE = "Food hygiene ratings (UK)", RECALLS = "Golf product recalls (US)", RECALLS_UK = "Golf product recalls (UK)", LAND = "ESA WorldCover land cover", FINE = "CHELSA climate averages";
/** Degrees along each side of a square. */
export const SIDE = { climate: 5, height: 5, land: 5, fine: 2, hygiene: 2, near: 1, grounds: 0.5 } as const;
type Kind = keyof typeof SIDE;

export const blockOf = (side: number, lat: number, lon: number) => `${Math.floor(lat / side) * side || 0},${Math.floor(lon / side) * side || 0}`;

export interface Credit { name: string; licence: string; attribution: string | null; terms_url: string | null }

export async function readBlock<T>(db: SqlDb, kind: Kind | "grounds_old" | "recalls" | "airports" | "areas", block: string): Promise<{ data: T; credit: Credit; at: string } | null> {
  const r = await db.first<Credit & { json: string; at: string }>(
    `SELECT b.json, b.at, s.name, s.licence, s.attribution, s.terms_url FROM place_blocks b JOIN sources s ON s.name = b.source
     WHERE b.kind = ? AND b.block = ? AND s.review_status = 'approved' AND s.can_store = 1`, [kind, block]);
  if (!r) return null;
  const { json, at, ...credit } = r;
  return { data: JSON.parse(json) as T, credit, at };
}

/** The grid the averages come on: half a degree of latitude by five eighths of longitude. */
export const climateCell = (lat: number, lon: number) => `${Math.round((lat + 90) / 0.5)},${Math.round((lon + 180) / 0.625) % 576}`;
/** Each row is twelve months of: mean, high and low in tenths of a degree, rain in mm, wind in tenths of m/s, where it blows from, and frost days. */
type ClimateBlock = Record<string, number[][]>;

async function climate(db: SqlDb, lat: number, lon: number) {
  const [b, closer] = await Promise.all([readBlock<ClimateBlock>(db, "climate", blockOf(SIDE.climate, lat, lon)), atPlace<number[][]>(db, "fine", lat, lon)]);
  const wide = b?.data[climateCell(lat, lon)];
  if (!b || !wide || wide.length !== 7) return null;
  // Inland, a hill or a valley can be ten degrees away from the average around it. The closer figures cover the
  // temperature, rain and frost there. Wind still comes from the wider ones.
  const f = closer?.v.length === 5 ? closer.v : null, c = f ? [f[0]!, f[1]!, f[2]!, f[3]!, wide[4]!, wide[5]!, f[4]!] : wide;
  const months = Array.from({ length: 12 }, (_, m): MonthIn => ({ mean_c: c[0]![m]! / 10, high_c: c[1]![m]! / 10, low_c: c[2]![m]! / 10, rain_mm: c[3]![m]!, wind_ms: c[4]![m]! / 10, wind_from_deg: c[5]![m]! < 0 ? null : c[5]![m]!, frost_days: c[6]![m]! }));
  const year = yearOfGolf(lat, months);
  return { best_months: year.best, best_in_words: monthsInWords(year.best) || null, months: year.months, exact: f !== null, credit: b.credit, closer: f && closer!.credit };
}

const NEAR_M = 1500;
/** What's kept for the nearest place we hold, from a square of figures by position. */
async function atPlace<T>(db: SqlDb, kind: "height" | "land" | "fine", lat: number, lon: number): Promise<{ v: T; credit: Credit } | null> {
  const b = await readBlock<Record<string, T>>(db, kind, blockOf(SIDE[kind], lat, lon));
  if (!b) return null;
  let best: { v: T; m: number } | null = null;
  for (const [k, v] of Object.entries(b.data)) {
    const [a, o] = k.split(",").map(Number) as [number, number];
    if (Math.abs(a - lat) > 0.02) continue;
    const m = distanceM({ lat, lon }, { lat: a, lon: o });
    if (m <= NEAR_M && m < (best?.m ?? Infinity)) best = { v, m };
  }
  return best && { v: best.v, credit: b.credit };
}
/** Height above sea level, and how much the ground varies within half a kilometre. */
async function height(db: SqlDb, lat: number, lon: number) {
  const x = await atPlace<[number, number]>(db, "height", lat, lon);
  return x && { altitude_m: x.v[0], relief_m: x.v[1], credit: x.credit };
}

/** Percent of the ground within half a kilometre that's woodland, grass or scrub, farmland, buildings, sand or bare, and water. Then km to the sea, or null past 30. */
export type Land = [number, number, number, number, number, number, number | null];
/** Seen from above, so it says open or wooded. It can't tell a links from a clifftop, so it doesn't try. */
export function landInWords([wood, , , built, , , sea]: Land): string {
  const near = sea !== null && sea <= 2 ? "By the sea" : null;
  const ground = wood >= 50 ? "wooded" : wood >= 25 ? "part wooded" : built >= 40 ? "built up around" : wood < 10 ? "open" : "mostly open";
  return near ? `${near}, ${ground}` : ground[0]!.toUpperCase() + ground.slice(1);
}
async function land(db: SqlDb, lat: number, lon: number) {
  const x = await atPlace<Land>(db, "land", lat, lon);
  if (!x) return null;
  const [woodland, open, farmland, buildings, sand, water, sea_km] = x.v;
  return { in_words: landInWords(x.v), percent: { woodland, open, farmland, buildings, sand, water }, sea_km, credit: x.credit };
}

/** [name, latitude, longitude, rating, date, id, scheme]. */
export type Kitchen = [string, number, number, string, string | null, number, string];
const PLAIN = new Set(["golf", "club", "course", "the", "restaurant", "bar", "catering", "at", "ltd", "limited", "and", "hotel", "country", "clubhouse", "house", "cafe"]);
const telling = (s: string) => keyWords(s).filter((w) => !PLAIN.has(w));

/** The kitchens at a club. A name has to share a word that isn't "golf", or be on the doorstep with nothing else to go by. */
export function kitchensAt(all: Kitchen[], name: string, lat: number, lon: number): Kitchen[] {
  const mine = telling(name);
  return all.flatMap((k) => {
    const m = distanceM({ lat, lon }, { lat: k[1], lon: k[2] });
    if (m > 2500) return [];
    const theirs = telling(k[0]), shared = mine.some((w) => theirs.some((t) => similarity(w, t) >= 0.85));
    return shared || (!theirs.length && m <= 400) ? [{ k, m }] : [];
  }).sort((a, b) => a.m - b.m).slice(0, 3).map((x) => x.k);
}

async function kitchens(db: SqlDb, name: string, lat: number, lon: number) {
  const b = await readBlock<Kitchen[]>(db, "hygiene", blockOf(SIDE.hygiene, lat, lon));
  if (!b) return null;
  const at = kitchensAt(b.data, name, lat, lon);
  return at.length ? { ratings: at.map(([n, , , rating, inspected, id, scheme]) => ({ name: n, rating, out_of: scheme === "FHRS" && /^\d$/.test(rating) ? 5 : null, inspected_on: inspected, url: `https://ratings.food.gov.uk/business/${id}` })), credit: b.credit } : null;
}

/** What a place is: s somewhere to stay, t a train station, g a golf shop, r a driving range, i indoor golf. */
export type Spot = [kind: "s" | "t" | "g" | "r" | "i", name: string, lat: number, lon: number, site: string | null];
/** [name, code, latitude, longitude, passengers a year in thousands]. */
export type Airport = [string, string, number, number, number];
export interface Near { name: string; km: number; url: string | null }
/** How far is still worth knowing about, in km, and how many to show. */
const REACH = { s: [10, 4], t: [8, 1], g: [25, 2], r: [15, 2], i: [25, 2] } as const;
const km = (lat: number, lon: number, a: number, o: number) => Math.round(distanceM({ lat, lon }, { lat: a, lon: o }) / 100) / 10;

/** The nearest few of each kind. A venue's own range or hotel shares its spot, so it comes out at 0 km. */
export function nearest(all: Spot[], lat: number, lon: number): Record<Spot[0], Near[]> {
  const out: Record<Spot[0], Near[]> = { s: [], t: [], g: [], r: [], i: [] };
  for (const [k, name, a, o, site] of all) {
    if (Math.abs(a - lat) > 0.25 || !out[k]) continue;
    const d = km(lat, lon, a, o);
    if (d <= REACH[k][0]) out[k].push({ name, km: d, url: site && `https://${site}` });
  }
  for (const k of Object.keys(out) as Spot[0][]) out[k] = out[k].sort((a, b) => a.km - b.km).slice(0, REACH[k][1]);
  return out;
}
/** The nearest airport, and a bigger one if it isn't much further: nobody flies to a golf trip through an airfield. */
export function airportsFor(all: Airport[], lat: number, lon: number): (Near & { code: string })[] {
  const by = all.map(([name, code, a, o, size]) => ({ name, code, km: km(lat, lon, a, o), size, url: null })).filter((x) => x.km <= 200).sort((a, b) => a.km - b.km);
  const first = by[0], big = by.find((x) => x.size >= 5000 && x.km <= 120);
  return [first, big !== first ? big : undefined].flatMap((x) => (x ? [{ name: x.name, code: x.code, km: x.km, url: x.url }] : []));
}

async function nearby(db: SqlDb, lat: number, lon: number) {
  // A place just over the line is in the next square.
  const squares = [...new Set([-0.1, 0.1].flatMap((a) => [-0.15, 0.15].map((o) => blockOf(SIDE.near, lat + a, lon + o))))];
  const [spots, air] = await Promise.all([Promise.all(squares.map((b) => readBlock<Spot[]>(db, "near", b))), readBlock<Airport[]>(db, "airports", "all")]);
  const got = spots.flatMap((b) => b ?? []);
  if (!got.length && !air) return null;
  const at = nearest(got.flatMap((b) => b.data), lat, lon);
  return {
    stay: at.s, station: at.t[0] ?? null, airports: air ? airportsFor(air.data, lat, lon) : [], golf_shops: at.g, driving_ranges: at.r, indoor_golf: at.i,
    credits: [...(got[0] ? [got[0].credit] : []), ...(air ? [air.credit] : [])],
  };
}

/** Everything about where a venue is. Parts we don't have are null. */
export async function placeOf(db: SqlDb, venueId: string, live: string) {
  const v = await db.first<{ id: string; name: string | null; country_code: string | null; latitude: number | null; longitude: number | null }>(
    `SELECT v.id, v.name, v.country_code, v.latitude, v.longitude FROM venues v WHERE v.id = ? AND v.status = 'published' ${live}`, [venueId]);
  if (!v) throw notFound("Venue not found");
  if (v.latitude === null || v.longitude === null) throw notFound("We don't know where this venue is yet");
  const [year, high, ground, food, near, own] = await Promise.all([climate(db, v.latitude, v.longitude), height(db, v.latitude, v.longitude), land(db, v.latitude, v.longitude), v.country_code === "GB" ? kitchens(db, v.name ?? "", v.latitude, v.longitude) : null, nearby(db, v.latitude, v.longitude), groundsAt(db, v.name ?? "", v.latitude, v.longitude)]);
  const strip = <T extends { credit: Credit }>(x: T | null) => { if (!x) return null; const { credit: _, ...rest } = x; return rest; };
  const weather = strip(year); if (weather) delete (weather as Partial<typeof weather>).closer;
  return {
    venue_id: v.id, name: v.name, altitude_m: high?.altitude_m ?? null, relief_m: high?.relief_m ?? null, setting: strip(ground), climate: weather as Omit<NonNullable<typeof weather>, "closer"> | null, hygiene: food?.ratings ?? [], grounds: strip(own),
    nearby: near && { stay: near.stay, station: near.station, airports: near.airports, golf_shops: near.golf_shops, driving_ranges: near.driving_ranges, indoor_golf: near.indoor_golf, attribution: near.credits },
    attribution: [...[year, year?.closer ? { credit: year.closer } : null, high, ground, food, own].flatMap((x) => (x ? [x.credit] : [])), ...(near?.credits ?? [])],
  };
}

export interface Recall { id: string; country: "US" | "GB"; date: string; title: string; product: string | null; hazard: string | null; remedy: string | null; units: string | null; url: string }

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim().slice(0, max) : null);
/** The US regulator's list. Toys and party games with "golf" in the name aren't golf equipment. */
/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- an answer from outside, checked value by value */
export const readRecalls = (body: any): Recall[] => (Array.isArray(body) ? body : []).flatMap((r: any): Recall[] => {
  const title = text(r?.Title, 300), url = text(r?.URL, 400), date = text(r?.RecallDate, 40)?.slice(0, 10);
  if (!title || !date || !/^\d{4}-\d\d-\d\d$/.test(date) || !url?.startsWith("https://www.cpsc.gov/") || !/\bgolf/i.test(title) || /\btoys?\b|billiard|lead paint/i.test(title)) return [];
  return [{ id: String(r.RecallNumber ?? r.RecallID).slice(0, 40), country: "US", date, title, product: text(r.Products?.[0]?.Name, 200), hazard: text(r.Hazards?.[0]?.Name, 400), remedy: text(r.Remedies?.[0]?.Name, 400), units: text(r.Products?.[0]?.NumberOfUnits, 200), url }];
}).sort((a, b) => b.date.localeCompare(a.date));

/** The UK's list, from GOV.UK. Its search also finds things that only mention golf in passing. */
/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- as above */
export const readUkRecalls = (body: any): Recall[] => (Array.isArray(body?.results) ? body.results : []).flatMap((r: any): Recall[] => {
  const title = text(r?.title, 300), date = text(r?.public_timestamp, 40)?.slice(0, 10), link = String(r?.link ?? "");
  const m = /^Product (?:Safety Report|Recall)s?: (.+?)\s*\((\d{4}-\d{4})\)$/.exec(title ?? "");
  if (!m || !date || !/^\d{4}-\d\d-\d\d$/.test(date) || !/^\/product-safety-alerts-reports-recalls\/[\w-]+$/.test(link) || !/\bgolf/i.test(`${title} ${r.description ?? ""}`)) return [];
  return [{ id: m[2]!, country: "GB", date, title: title!, product: m[1]!, hazard: text(r.description, 400), remedy: null, units: null, url: `https://www.gov.uk${link}` }];
}).sort((a: Recall, b: Recall) => b.date.localeCompare(a.date));

const LISTS = [
  { source: RECALLS, block: "all", url: "https://www.saferproducts.gov/RestWebServices/Recall?format=json&RecallTitle=golf", read: readRecalls },
  { source: RECALLS_UK, block: "gb", url: "https://www.gov.uk/api/search.json?q=golf&filter_format=product_safety_alert_report_recall&count=100", read: readUkRecalls },
];
const WEEK = 7 * 24 * 3600_000;
/** Looks for new recalls once a week, one country's list at a time. Says what it did, or null when it isn't time. */
export async function refreshRecalls(db: SqlDb): Promise<string | null> {
  const ok = await db.all<{ name: string }>("SELECT name FROM sources WHERE name IN (?, ?) AND review_status = 'approved' AND can_store = 1", [RECALLS, RECALLS_UK]);
  for (const l of LISTS.filter((x) => ok.some((s) => s.name === x.source))) {
    const had = await db.first<{ json: string; at: string }>("SELECT json, at FROM place_blocks WHERE kind = 'recalls' AND block = ?", [l.block]);
    if (had && Date.now() - Date.parse(had.at) < WEEK) continue;
    const res = await get(l.url, { accept: "application/json" });
    const list = typeof res === "string" || !res.ok ? [] : l.read(await res.json().catch(() => null));
    const old = had ? (JSON.parse(had.json) as Recall[]) : [];
    // An empty answer is far likelier to be a fault than every recall being withdrawn. Either way, it waits a week.
    const keep = list.length ? list : old;
    await db.run("INSERT INTO place_blocks (kind, block, source, json, at) VALUES ('recalls', ?, ?, ?, ?) ON CONFLICT(kind, block) DO UPDATE SET json = excluded.json, at = excluded.at", [l.block, l.source, JSON.stringify(keep), nowIso()]);
    const fresh = keep.filter((r) => !old.some((o) => o.id === r.id)).length;
    return fresh ? `Found ${fresh} golf ${fresh === 1 ? "recall" : "recalls"}` : "Checked for recalls, none new";
  }
  return null;
}

export async function recalls(db: SqlDb, q: string | null) {
  const lists = (await Promise.all(LISTS.map((l) => readBlock<Recall[]>(db, "recalls", l.block)))).flatMap((b) => b ?? []);
  const words = (q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const all = lists.flatMap((b) => b.data).map((r) => ({ ...r, country: r.country ?? "US" })).sort((a, b) => b.date.localeCompare(a.date));
  return {
    data: all.filter((r) => { const t = `${r.title} ${r.product ?? ""} ${r.date}`.toLowerCase(); return words.every((w) => t.includes(w)); }),
    checked_at: lists.map((b) => b.at).sort()[0] ?? null, attribution: lists.map((b) => b.credit),
  };
}

export type Climb = [altitude_m: number, range_m: number, holes: (number | null)[]];
/** Climb per hole for the maps at one spot. From the map's own database, because it was worked out from the map. */
export async function climbsAt(osm: SqlDb, lat: number, lon: number, ids: string[]): Promise<Record<string, Climb>> {
  const squares = [...new Set([-0.02, 0, 0.02].flatMap((a) => [-0.02, 0, 0.02].map((o) => blockOf(SIDE.height, lat + a, lon + o))))];
  const rows = await osm.all<{ json: string }>("SELECT json FROM osm_heights WHERE block IN (SELECT value FROM json_each(?))", [JSON.stringify(squares)]);
  const out: Record<string, Climb> = {};
  for (const r of rows) { const all = JSON.parse(r.json) as Record<string, Climb>; for (const id of ids) if (all[id]) out[id] = all[id]; }
  return out;
}

/** [part of the country or null, country, courses, twelve months of: score, high in C, rain in mm, wind in m/s, hours of daylight]. Each is the middle value across the area's courses. */
export type Area = [name: string | null, country: string, courses: number, months: [number, number, number, number, number][]];
const BEST = (months: Area[3]) => { const top = Math.max(...months.map((m) => m[0])); return top < 35 ? [] : months.flatMap((m, i) => (m[0] >= top - 15 ? [i + 1] : [])); };
/** Where the weather usually suits golf. With a month, the best places in it come first. */
export async function whenToPlay(db: SqlDb, month: number | null, country: string | null) {
  if (month !== null && !(Number.isInteger(month) && month >= 1 && month <= 12)) throw badRequest("bad_month", "month is a number from 1 to 12");
  const b = await readBlock<Area[]>(db, "areas", "all");
  const rows = (b?.data ?? []).filter((a) => !country || a[1] === country.toUpperCase()).map(([name, country_code, courses, months]) => {
    const best = BEST(months);
    return { name, country_code, courses, best_months: best, best_in_words: monthsInWords(best) || null, months: months.map(([score, high_c, rain_mm, wind_ms, daylight_h], i) => ({ month: i + 1, score, high_c, rain_mm, wind_ms, daylight_h })) };
  });
  if (month) rows.sort((x, y) => y.months[month - 1]!.score - x.months[month - 1]!.score || y.courses - x.courses);
  return { data: rows, attribution: b ? [b.credit] : [] };
}
