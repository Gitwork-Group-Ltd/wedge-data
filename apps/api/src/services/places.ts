/**
 * What a venue's surroundings say about it: the weather through the year, height above sea level, and the kitchen's
 * hygiene rating. Also product recalls. All of it is kept by map square and looked up when asked for.
 */
import { distanceM, keyWords, similarity } from "@hub/matching";
import { monthsInWords, yearOfGolf, type MonthIn } from "@hub/scoring";
import type { SqlDb } from "../lib/db.js";
import { notFound } from "../lib/errors.js";
import { nowIso } from "../lib/ids.js";
import { get } from "./fetcher.js";

export const CLIMATE = "NASA POWER climate averages", HEIGHT = "Copernicus ground height", HYGIENE = "Food hygiene ratings (UK)", RECALLS = "Golf product recalls (US)";
/** Degrees along each side of a square. */
export const SIDE = { climate: 5, height: 5, hygiene: 2 } as const;
type Kind = keyof typeof SIDE;

export const blockOf = (side: number, lat: number, lon: number) => `${Math.floor(lat / side) * side || 0},${Math.floor(lon / side) * side || 0}`;

export interface Credit { name: string; licence: string; attribution: string | null; terms_url: string | null }

async function read<T>(db: SqlDb, kind: Kind | "recalls", block: string): Promise<{ data: T; credit: Credit; at: string } | null> {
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
  const b = await read<ClimateBlock>(db, "climate", blockOf(SIDE.climate, lat, lon));
  const c = b?.data[climateCell(lat, lon)];
  if (!b || !c || c.length !== 7) return null;
  const months = Array.from({ length: 12 }, (_, m): MonthIn => ({ mean_c: c[0]![m]! / 10, high_c: c[1]![m]! / 10, low_c: c[2]![m]! / 10, rain_mm: c[3]![m]!, wind_ms: c[4]![m]! / 10, wind_from_deg: c[5]![m]! < 0 ? null : c[5]![m]!, frost_days: c[6]![m]! }));
  const year = yearOfGolf(lat, months);
  return { best_months: year.best, best_in_words: monthsInWords(year.best) || null, months: year.months, credit: b.credit };
}

const NEAR_M = 1500;
/** Height above sea level, and how much the ground varies within half a kilometre. From the nearest place we hold. */
async function height(db: SqlDb, lat: number, lon: number) {
  const b = await read<Record<string, [number, number]>>(db, "height", blockOf(SIDE.height, lat, lon));
  if (!b) return null;
  let best: { v: [number, number]; m: number } | null = null;
  for (const [k, v] of Object.entries(b.data)) {
    const [a, o] = k.split(",").map(Number) as [number, number];
    if (Math.abs(a - lat) > 0.02) continue;
    const m = distanceM({ lat, lon }, { lat: a, lon: o });
    if (m <= NEAR_M && m < (best?.m ?? Infinity)) best = { v, m };
  }
  return best && { altitude_m: best.v[0], relief_m: best.v[1], credit: b.credit };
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
  const b = await read<Kitchen[]>(db, "hygiene", blockOf(SIDE.hygiene, lat, lon));
  if (!b) return null;
  const at = kitchensAt(b.data, name, lat, lon);
  return at.length ? { ratings: at.map(([n, , , rating, inspected, id, scheme]) => ({ name: n, rating, out_of: scheme === "FHRS" && /^\d$/.test(rating) ? 5 : null, inspected_on: inspected, url: `https://ratings.food.gov.uk/business/${id}` })), credit: b.credit } : null;
}

/** Everything about where a venue is. Parts we don't have are null. */
export async function placeOf(db: SqlDb, venueId: string, live: string) {
  const v = await db.first<{ id: string; name: string | null; country_code: string | null; latitude: number | null; longitude: number | null }>(
    `SELECT v.id, v.name, v.country_code, v.latitude, v.longitude FROM venues v WHERE v.id = ? AND v.status = 'published' ${live}`, [venueId]);
  if (!v) throw notFound("Venue not found");
  if (v.latitude === null || v.longitude === null) throw notFound("We don't know where this venue is yet");
  const [year, high, food] = await Promise.all([climate(db, v.latitude, v.longitude), height(db, v.latitude, v.longitude), v.country_code === "GB" ? kitchens(db, v.name ?? "", v.latitude, v.longitude) : null]);
  const strip = <T extends { credit: Credit }>(x: T | null) => { if (!x) return null; const { credit: _, ...rest } = x; return rest; };
  return {
    venue_id: v.id, name: v.name, altitude_m: high?.altitude_m ?? null, relief_m: high?.relief_m ?? null, climate: strip(year), hygiene: food?.ratings ?? [],
    attribution: [year, high, food].flatMap((x) => (x ? [x.credit] : [])),
  };
}

export interface Recall { id: string; date: string; title: string; product: string | null; hazard: string | null; remedy: string | null; units: string | null; url: string }

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim().slice(0, max) : null);
/** The US regulator's list. Toys and party games with "golf" in the name aren't golf equipment. */
/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- an answer from outside, checked value by value */
export const readRecalls = (body: any): Recall[] => (Array.isArray(body) ? body : []).flatMap((r: any): Recall[] => {
  const title = text(r?.Title, 300), url = text(r?.URL, 400), date = text(r?.RecallDate, 40)?.slice(0, 10);
  if (!title || !date || !/^\d{4}-\d\d-\d\d$/.test(date) || !url?.startsWith("https://www.cpsc.gov/") || !/\bgolf/i.test(title) || /\btoys?\b|billiard|lead paint/i.test(title)) return [];
  return [{ id: String(r.RecallNumber ?? r.RecallID).slice(0, 40), date, title, product: text(r.Products?.[0]?.Name, 200), hazard: text(r.Hazards?.[0]?.Name, 400), remedy: text(r.Remedies?.[0]?.Name, 400), units: text(r.Products?.[0]?.NumberOfUnits, 200), url }];
}).sort((a, b) => b.date.localeCompare(a.date));

const WEEK = 7 * 24 * 3600_000;
/** Looks for new recalls once a week. Says what it did, or null when it isn't time. */
export async function refreshRecalls(db: SqlDb): Promise<string | null> {
  if (!(await db.first("SELECT 1 FROM sources WHERE name = ? AND review_status = 'approved' AND can_store = 1", [RECALLS]))) return null;
  const had = await db.first<{ json: string; at: string }>("SELECT json, at FROM place_blocks WHERE kind = 'recalls' AND block = 'all'");
  if (had && Date.now() - Date.parse(had.at) < WEEK) return null;
  const res = await get("https://www.saferproducts.gov/RestWebServices/Recall?format=json&RecallTitle=golf", { accept: "application/json" });
  const list = typeof res === "string" || !res.ok ? [] : readRecalls(await res.json().catch(() => null));
  const old = had ? (JSON.parse(had.json) as Recall[]) : [];
  // An empty answer is far likelier to be a fault than every recall being withdrawn. Either way, it waits a week.
  const keep = list.length ? list : old;
  await db.run("INSERT INTO place_blocks (kind, block, source, json, at) VALUES ('recalls', 'all', ?, ?, ?) ON CONFLICT(kind, block) DO UPDATE SET json = excluded.json, at = excluded.at", [RECALLS, JSON.stringify(keep), nowIso()]);
  const fresh = keep.filter((r) => !old.some((o) => o.id === r.id)).length;
  return fresh ? `Found ${fresh} golf ${fresh === 1 ? "recall" : "recalls"}` : "Checked for recalls, none new";
}

export async function recalls(db: SqlDb, q: string | null) {
  const b = await read<Recall[]>(db, "recalls", "all");
  const words = (q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const all = b?.data ?? [];
  return { data: all.filter((r) => { const t = `${r.title} ${r.product ?? ""} ${r.date}`.toLowerCase(); return words.every((w) => t.includes(w)); }), checked_at: b?.at ?? null, attribution: b ? [b.credit] : [] };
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
