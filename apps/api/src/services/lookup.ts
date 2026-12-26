/** Finding our venues from the outside: by place, by another system's id, and by matching someone else's list. */
import { distanceM, keyWords, matchPlaces, nameScore } from "@hub/matching";
import type { SqlDb } from "../lib/db.js";
import { indexable, lookUp } from "./search.js";
import { badRequest } from "../lib/errors.js";

interface Row { id: string; name: string | null; english_name: string | null; country_code: string | null; region: string | null; locality: string | null; latitude: number; longitude: number }
const COLS = "v.id, v.name, v.english_name, v.country_code, v.region, v.locality, v.latitude, v.longitude";

export function parsePoint(s: string, field = "near"): { lat: number; lon: number } {
  const [lat, lon, ...rest] = s.split(",").map((x) => (x.trim() === "" ? NaN : Number(x)));
  if (rest.length || !(Math.abs(lat!) <= 90) || !(Math.abs(lon!) <= 180)) throw badRequest("invalid_field", `${field} must be latitude,longitude, such as 56.34,-2.80`);
  return { lat: lat!, lon: lon! };
}

/** `live` is the extra SQL that keeps fictional venues out of a production answer. */
export async function venuesNear(db: SqlDb, at: { lat: number; lon: number }, km: number, limit: number, live: string) {
  const dLat = km / 110.5;
  const dLon = Math.min(180, km / (111.3 * Math.max(0.01, Math.cos((Math.min(89.9, Math.abs(at.lat) + dLat) * Math.PI) / 180))));
  // Either side of the date line is still nearby.
  const wrap = [at.lon, at.lon - 360, at.lon + 360].filter((l) => l + dLon >= -180 && l - dLon <= 180);
  const rows = await db.all<Row>(
    `SELECT ${COLS} FROM venues v INDEXED BY venues_place WHERE v.latitude BETWEEN ? AND ? AND (${wrap.map(() => "v.longitude BETWEEN ? AND ?").join(" OR ")}) AND v.status = 'published' ${live}`,
    [at.lat - dLat, at.lat + dLat, ...wrap.flatMap((l) => [l - dLon, l + dLon])]);
  return rows.map((r) => ({ ...r, distance_m: Math.round(distanceM(at, { lat: r.latitude, lon: r.longitude })) }))
    .filter((r) => r.distance_m <= km * 1000).sort((a, b) => a.distance_m - b.distance_m).slice(0, limit);
}

export interface Wanted { ref: string; name: string; country: string | null; lat: number | null; lon: number | null }
export const MATCH_MAX = 50;
/** A name on its own means reading every venue in a country, so fewer at a time. */
export const MATCH_NAME_ONLY_MAX = 10;

export function parseWanted(raw: unknown): Wanted[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > MATCH_MAX) throw badRequest("invalid_field", `places must list between 1 and ${MATCH_MAX} places`);
  const out = raw.map((p: Record<string, unknown> | null, i): Wanted => {
    const fail = (why: string) => badRequest("invalid_field", `Place ${i + 1}: ${why}`);
    if (typeof p?.name !== "string" || !p.name.trim() || p.name.length > 200) throw fail("needs a name");
    const has = p.latitude != null || p.longitude != null;
    if (has && !(typeof p.latitude === "number" && typeof p.longitude === "number" && Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180)) throw fail("latitude and longitude must both be numbers");
    const country = typeof p.country === "string" && /^[A-Za-z]{2}$/.test(p.country) ? p.country.toUpperCase() : null;
    if (!has && !country) throw fail("needs a latitude and longitude, or a two-letter country");
    return { ref: String(p.ref ?? i + 1).slice(0, 100), name: p.name.trim(), country, lat: has ? (p.latitude as number) : null, lon: has ? (p.longitude as number) : null };
  });
  if (out.filter((p) => p.lat === null).length > MATCH_NAME_ONLY_MAX) throw badRequest("invalid_field", `At most ${MATCH_NAME_ONLY_MAX} places without a latitude and longitude at a time`);
  return out;
}

/**
 * Someone else's list, turned into our ids. "same" is safe to use as it is. "maybe" lists the closest few
 * for a person. A name without a place is never more than "maybe".
 */
export async function matchVenues(db: SqlDb, wanted: Wanted[], live: string) {
  const placed = wanted.map((w, i) => ({ w, i })).filter((x) => x.w.lat !== null);
  const around = placed.length ? await db.all<Row & { row: number }>(
    `SELECT json_extract(j.value,'$[2]') AS row, ${COLS} FROM json_each(?) j CROSS JOIN venues v INDEXED BY venues_place
     WHERE v.latitude BETWEEN json_extract(j.value,'$[0]') - 0.03 AND json_extract(j.value,'$[0]') + 0.03
       AND v.longitude BETWEEN json_extract(j.value,'$[1]') - json_extract(j.value,'$[3]') AND json_extract(j.value,'$[1]') + json_extract(j.value,'$[3]') AND v.status = 'published' ${live}`,
    [JSON.stringify(placed.map(({ w, i }) => [w.lat, w.lon, i, 0.03 / Math.max(0.05, Math.cos((w.lat! * Math.PI) / 180))]))]) : [];
  const near = new Map<number, Row[]>();
  for (const { row, ...r } of around) near.set(row, [...(near.get(row) ?? []), r]);

  return Promise.all(wanted.map(async (w, i) => {
    const show = (r: Row, score: number, reasons: string[]) => ({ venue_id: r.id, name: r.name, english_name: r.english_name, locality: r.locality, country_code: r.country_code, score, reasons });
    if (w.lat === null) {
      const words = keyWords(w.name).filter(indexable).sort((a, b) => b.length - a.length);
      const having = (l: string[]) => db.all<Row>(`SELECT ${COLS} FROM venues v WHERE v.rowid IN (SELECT rowid FROM venues_fts WHERE venues_fts MATCH ? LIMIT 1500) AND v.country_code = ? AND v.status = 'published' ${live} LIMIT 200`, [`normalised_name : (${lookUp(l, " AND ")})`, w.country]);
      // Every telling word first. Failing that, the longest, in case one is spelt another way.
      let rows = words.length ? await having(words) : [];
      if (!rows.length && words.length > 1) rows = await having(words.slice(0, 1));
      const hits = rows.map((r) => ({ r, s: Math.round(Math.max(nameScore(w.name, r.name ?? ""), nameScore(w.name, r.english_name ?? "")) * 100) / 100 })).filter((x) => x.s >= 0.7).sort((a, b) => b.s - a.s).slice(0, 3);
      return { ref: w.ref, verdict: hits.length ? "maybe" : "none", venue_id: null, candidates: hits.map((x) => show(x.r, x.s, [`names ${Math.round(x.s * 100)}% alike`])) };
    }
    const hits = (near.get(i) ?? []).map((r) => ({ r, m: matchPlaces({ name: w.name, lat: w.lat!, lon: w.lon! }, { name: r.name, english: r.english_name, lat: r.latitude, lon: r.longitude }) }))
      .filter((x) => x.m.verdict !== "different").sort((a, b) => b.m.score - a.m.score);
    const same = hits.filter((x) => x.m.verdict === "same");
    // Two that both fit is a question, not an answer.
    if (same.length === 1) return { ref: w.ref, verdict: "same", venue_id: same[0]!.r.id, candidates: [show(same[0]!.r, same[0]!.m.score, same[0]!.m.reasons)] };
    return { ref: w.ref, verdict: hits.length ? "maybe" : "none", venue_id: null, candidates: hits.slice(0, 3).map((x) => show(x.r, x.m.score, x.m.reasons)) };
  }));
}

/** For spreadsheets. A cell that starts like a formula is quoted so it's read as text. */
export function csv(rows: Record<string, unknown>[], cols: string[]): string {
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return "";
    const s = typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n") + "\r\n";
}
