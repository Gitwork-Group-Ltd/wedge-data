/**
 * Weather a golfer can use: the next two days at a club, the daylight, and the best few hours to play.
 * It comes from a government forecast whose terms someone here has approved on the Sources page.
 * Until then it isn't asked. Answers are kept, because both services ask for that.
 */
import { airEffect } from "@hub/scoring";
import type { Env } from "../env.js";
import type { SqlDb } from "../lib/db.js";
import { HttpError, notFound } from "../lib/errors.js";
import { nowIso } from "../lib/ids.js";
import type { SourceRow } from "../repo/sources.js";
import { get } from "./fetcher.js";

export interface Hour {
  time: string; temp_c: number | null; wind_ms: number | null; gust_ms: number | null; wind_from_deg: number | null;
  rain_mm: number | null; rain_chance: number | null; humidity: number | null; uv: number | null; thunder: boolean;
}
export interface Forecast { altitude_m: number | null; hours: Hour[] }
export const FORECASTS = { us: "US National Weather Service", world: "MET Norway" } as const;
/** England only. The gauges just over the border don't matter enough to ask about. */
export const RAIN = "Environment Agency rain gauges";

const HOUR = 3_600_000;
const MAX_HOURS = 48;
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const tenth = (v: number) => Math.round(v * 10) / 10 || 0;

/* eslint-disable @typescript-eslint/no-explicit-any -- answers from outside, checked value by value */
export function readMetNorway(body: any): Forecast {
  const hours = (Array.isArray(body?.properties?.timeseries) ? body.properties.timeseries : []).flatMap((t: any): Hour[] => {
    const d = t?.data?.instant?.details, next = t?.data?.next_1_hours;
    // Later on it only has one entry every six hours. Those aren't hours, so they're left out.
    if (!d || !next || Number.isNaN(Date.parse(t.time))) return [];
    return [{ time: new Date(t.time).toISOString(), temp_c: n(d.air_temperature), wind_ms: n(d.wind_speed), gust_ms: n(d.wind_speed_of_gust), wind_from_deg: n(d.wind_from_direction), rain_mm: n(next.details?.precipitation_amount), rain_chance: n(next.details?.probability_of_precipitation), humidity: n(d.relative_humidity), uv: n(d.ultraviolet_index_clear_sky), thunder: /thunder/.test(String(next.summary?.symbol_code)) }];
  });
  return { altitude_m: n(body?.geometry?.coordinates?.[2]), hours: hours.slice(0, MAX_HOURS) };
}

const POINTS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
export function readUsWeather(body: any): Forecast {
  const p = body?.properties;
  const hours = (Array.isArray(p?.periods) ? p.periods : []).flatMap((t: any): Hour[] => {
    if (Number.isNaN(Date.parse(t?.startTime))) return [];
    const temp = n(t.temperature), point = POINTS.indexOf(t.windDirection);
    // "10 to 15 mph" is steady wind with stronger spells.
    const mph = (String(t.windSpeed ?? "").match(/\d+/g) ?? []).map(Number);
    return [{
      time: new Date(t.startTime).toISOString(), temp_c: temp === null ? null : tenth(t.temperatureUnit === "F" ? ((temp - 32) * 5) / 9 : temp),
      wind_ms: mph.length ? tenth(mph[0]! / 2.23694) : null, gust_ms: mph.length > 1 ? tenth(mph.at(-1)! / 2.23694) : null, wind_from_deg: point < 0 ? null : point * 22.5,
      rain_mm: null, rain_chance: n(t.probabilityOfPrecipitation?.value), humidity: n(t.relativeHumidity?.value), uv: null, thunder: /thunder/i.test(String(t.shortForecast)),
    }];
  });
  return { altitude_m: n(p?.elevation?.value), hours: hours.slice(0, MAX_HOURS) };
}

/** Sunrise and sunset, worked out here: no service needed. Null where the sun doesn't rise or doesn't set that day. */
export function daylight(lat: number, lon: number, day: string): { sunrise: string; sunset: string } | null {
  const rad = Math.PI / 180;
  const noon = Math.round(Date.parse(`${day}T12:00:00Z`) / 86_400_000 + 2440587.5 - 2451545.0009 + lon / 360) + 0.0009 - lon / 360;
  const m = (357.5291 + 0.98560028 * noon) % 360;
  const c = 1.9148 * Math.sin(m * rad) + 0.02 * Math.sin(2 * m * rad) + 0.0003 * Math.sin(3 * m * rad);
  const l = (m + c + 180 + 102.9372) % 360;
  const transit = 2451545 + noon + 0.0053 * Math.sin(m * rad) - 0.0069 * Math.sin(2 * l * rad);
  const dec = Math.asin(Math.sin(l * rad) * Math.sin(23.4397 * rad));
  const w = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * Math.sin(dec)) / (Math.cos(lat * rad) * Math.cos(dec));
  if (Math.abs(w) > 1) return null;
  const half = Math.acos(w) / rad / 360;
  const iso = (jd: number) => new Date(Math.round(((jd - 2440587.5) * 86_400_000) / 60_000) * 60_000).toISOString();
  return { sunrise: iso(transit - half), sunset: iso(transit + half) };
}

/** Warnings worth acting on. Heavy wind is where good players start changing two or more clubs. */
export function warnings(h: Hour): string[] {
  const w = [];
  if (h.thunder) w.push("lightning");
  if (h.temp_c !== null && h.temp_c <= 1) w.push("frost");
  if (h.temp_c !== null && h.temp_c >= 32) w.push("heat");
  if ((h.wind_ms ?? 0) >= 11 || (h.gust_ms ?? 0) >= 16) w.push("strong wind");
  if ((h.rain_mm ?? 0) >= 2.5) w.push("heavy rain");
  return w;
}

const ROUND_HOURS = 4;
/** Our own simple score: wind, rain and discomfort, lower is better. Lightning and frost rule an hour out. */
export function bestTime(hours: Hour[], lit: (t: number) => boolean): { from: string; to: string } | null {
  const cost = (h: Hour) => {
    const at = Date.parse(h.time), bad = warnings(h);
    if (h.temp_c === null || h.wind_ms === null || !lit(at) || !lit(at + HOUR) || bad.includes("lightning") || bad.includes("frost")) return Infinity;
    return h.wind_ms + (h.rain_mm ?? 0) * 6 + (h.rain_mm === null ? (h.rain_chance ?? 0) / 15 : 0) + Math.max(0, 12 - h.temp_c) * 0.4 + Math.max(0, h.temp_c - 26) * 0.6;
  };
  let best: { from: string; to: string; cost: number } | null = null;
  for (let i = 0; i + ROUND_HOURS <= hours.length; i++) {
    const run = hours.slice(i, i + ROUND_HOURS);
    if (Date.parse(run.at(-1)!.time) - Date.parse(run[0]!.time) !== (ROUND_HOURS - 1) * HOUR) continue;
    const c = run.reduce((t, h) => t + cost(h), 0);
    if (c < (best?.cost ?? Infinity)) best = { from: run[0]!.time, to: new Date(Date.parse(run.at(-1)!.time) + HOUR).toISOString(), cost: c };
  }
  return best && { from: best.from, to: best.to };
}

/** Rain already in the ground, from a gauge's quarter-hourly readings. Null when the gauge has missed more than a tenth of them. */
export function readRain(csv: string, now = Date.now()): { last_24h_mm: number; last_7d_mm: number } | null {
  let day = 0, week = 0, seen = 0;
  for (const line of csv.split("\n").slice(1)) {
    const cut = line.lastIndexOf(","), at = Date.parse(line.slice(0, line.indexOf(","))), mm = Number(line.slice(cut + 1));
    // A gauge that jams or is being serviced can report silly amounts.
    if (cut < 0 || Number.isNaN(at) || !(mm >= 0 && mm < 50) || now - at > 7 * 24 * HOUR) continue;
    seen++; week += mm; if (now - at <= 24 * HOUR) day += mm;
  }
  return seen < 600 ? null : { last_24h_mm: tenth(day), last_7d_mm: tenth(week) };
}

const EA = "https://environment.data.gov.uk/flood-monitoring/id/";
async function rainAt(env: Env, lat: number, lon: number) {
  const found = (await ask(`${EA}stations?parameter=rainfall&lat=${lat.toFixed(3)}&long=${lon.toFixed(3)}&dist=15`, env)) as any;
  const km = (s: any) => Math.hypot(s.lat - lat, (s.long - lon) * Math.cos((lat * Math.PI) / 180)) * 111.2;
  const near = (Array.isArray(found?.items) ? found.items : []).filter((s: any) => n(s?.lat) !== null && n(s?.long) !== null).sort((a: any, b: any) => km(a) - km(b)).slice(0, 2);
  for (const s of near) {
    const id = /\/measures\/([\w-]+-rainfall-[\w-]*15_min-mm)$/.exec(String(s.measures?.[0]?.["@id"]))?.[1];
    if (!id) continue;
    const res = await get(`${EA}measures/${id}/readings.csv?since=${new Date(Date.now() - 7 * 24 * HOUR).toISOString().slice(0, 19)}Z&_limit=1000`, {});
    const rain = typeof res === "string" || !res.ok ? null : readRain(await res.text());
    if (rain) return { ...rain, gauge_km: tenth(km(s)) };
  }
  return null;
}

/** A warning someone official has put out for the area around a venue. */
export interface Alert { kind: "flood" | "weather"; level: "severe" | "warning" | "watch"; title: string; area: string | null; from: string | null; until: string | null; url: string }
const words = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim().slice(0, max) : null);
const when = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const LEVELS = ["severe", "warning", "watch"] as const;
const worstFirst = (list: Alert[]) => list.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level)).slice(0, 5);

/** Flood warnings in England. Level 4 means it's over. */
export const readFloods = (body: any): Alert[] => worstFirst((Array.isArray(body?.items) ? body.items : []).flatMap((f: any): Alert[] => {
  const level = LEVELS[n(f?.severityLevel)! - 1], id = String(f?.floodAreaID ?? "");
  if (!level || !/^\w{4,30}$/.test(id)) return [];
  return [{ kind: "flood", level, title: words(f.severity) ?? "Flood alert", area: words(f.description), from: when(f.timeMessageChanged), until: null, url: `https://check-for-flooding.service.gov.uk/target-area/${id}` }];
}));
/** Weather alerts in the US. Tests, drills and cancelled ones are left out, and so are statements that ask nothing of anyone. */
export const readUsAlerts = (body: any, now = Date.now()): Alert[] => worstFirst((Array.isArray(body?.features) ? body.features : []).flatMap((f: any): Alert[] => {
  const p = f?.properties, title = words(p?.event), until = when(p?.ends) ?? when(p?.expires);
  if (!title || p.status !== "Actual" || p.messageType === "Cancel" || (until && Date.parse(until) < now) || !["Extreme", "Severe", "Moderate"].includes(p.severity)) return [];
  return [{ kind: /flood/i.test(title) ? "flood" : "weather", level: p.severity === "Extreme" ? "severe" : /warning/i.test(title) ? "warning" : "watch", title, area: words(p.areaDesc), from: when(p.onset) ?? when(p.effective), until, url: "https://www.weather.gov/alerts" }];
}));

async function ask(url: string, env: Env): Promise<unknown> {
  // Both want to know who is asking. The hub's own address does that, with nobody's name in it.
  const who = env.PUBLIC_ORIGIN ? new URL(env.PUBLIC_ORIGIN).hostname : "golf-data-hub";
  const res = await get(url, { accept: "application/geo+json, application/json", "user-agent": `golf-data-hub/1.0 ${who}` });
  if (typeof res === "string" || !res.ok) throw new HttpError(503, "forecast_unavailable", "The forecast service didn't answer. Try again in a few minutes.");
  return res.json();
}

/** The service takes four decimals at most, about 11 metres. */
const place = (x: number) => String(Number(x.toFixed(4)));

async function fetchForecast(env: Env, which: keyof typeof FORECASTS, lat: number, lon: number): Promise<Forecast> {
  if (which === "world") return readMetNorway(await ask(`https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${place(lat)}&lon=${place(lon)}`, env));
  const point = (await ask(`https://api.weather.gov/points/${place(lat)},${place(lon)}`, env)) as any;
  const next = String(point?.properties?.forecastHourly);
  if (!next.startsWith("https://api.weather.gov/gridpoints/")) throw new HttpError(503, "forecast_unavailable", "The forecast service gave an answer we can't use.");
  return readUsWeather(await ask(next, env));
}

/** An answer from outside, kept for a while. When the service is down, one from the last 12 hours is better than none. */
async function keep<T>(db: SqlDb, k: string, hours: number, fresh: () => Promise<T>): Promise<{ value: T; at: string }> {
  const kept = await db.first<{ json: string; at: string }>("SELECT json, at FROM kept_answers WHERE k = ?", [k]);
  const age = kept ? Date.now() - Date.parse(kept.at) : Infinity;
  if (age < hours * HOUR) return { value: JSON.parse(kept!.json) as T, at: kept!.at };
  try {
    const value = await fresh(), at = nowIso();
    await db.batch([
      { sql: "INSERT INTO kept_answers (k, json, at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET json = excluded.json, at = excluded.at", params: [k, JSON.stringify(value), at] },
      { sql: "DELETE FROM kept_answers WHERE k >= 'weather:' AND k < 'weather;' AND at < ?", params: [new Date(Date.now() - 24 * HOUR).toISOString()] },
    ]);
    return { value, at };
  } catch (e) {
    if (age > 12 * HOUR) throw e;
    return { value: JSON.parse(kept!.json) as T, at: kept!.at };
  }
}

export async function conditionsAt(env: Env, db: SqlDb, venueId: string, live: string) {
  const v = await db.first<{ id: string; name: string | null; country_code: string | null; latitude: number | null; longitude: number | null }>(
    `SELECT v.id, v.name, v.country_code, v.latitude, v.longitude FROM venues v WHERE v.id = ? AND v.status = 'published' ${live}`, [venueId]);
  if (!v) throw notFound("Venue not found");
  if (v.latitude === null || v.longitude === null) throw notFound("We don't know where this venue is yet");
  const which = v.country_code === "US" ? "us" : "world";
  const ready = await db.all<SourceRow>("SELECT * FROM sources WHERE name IN (?, ?) AND review_status = 'approved'", [FORECASTS[which], FORECASTS.world]);
  const gauges = await db.first<SourceRow>("SELECT * FROM sources WHERE name = ? AND review_status = 'approved'", [RAIN]);
  const source = ready.find((s) => s.name === FORECASTS[which]) ?? ready[0];
  if (!source) throw new HttpError(503, "not_switched_on", `Weather isn't switched on here yet. An admin approves ${FORECASTS[which]} under Sources.`);

  const us = source.name === FORECASTS.us;
  const [lat, lon] = [v.latitude, v.longitude];
  // MET Norway asks for three hours between looks at one place. The US service redoes its hourly one about once an hour.
  const england = gauges && v.country_code === "GB";
  const [{ value: forecast, at }, rain, alerts] = await Promise.all([
    keep(db, `weather:${us ? "us" : "world"}:${v.id}`, us ? 1 : 3, () => fetchForecast(env, us ? "us" : "world", lat, lon)),
    england ? keep(db, `weather:rain:${v.id}`, 6, () => rainAt(env, lat, lon)).then((r) => r.value, () => null) : null,
    // Null means nobody could be asked. That isn't the same as no warnings.
    england ? keep(db, `weather:alerts:${v.id}`, 1, async () => readFloods(await ask(`${EA}floods?lat=${lat.toFixed(3)}&long=${lon.toFixed(3)}&dist=5`, env))).then((r) => r.value, () => null)
      : us ? keep(db, `weather:alerts:${v.id}`, 1, async () => readUsAlerts(await ask(`https://api.weather.gov/alerts/active?point=${place(lat)},${place(lon)}`, env))).then((r) => r.value, () => null) : null,
  ]);

  const from = Date.now() - HOUR;
  const hours = forecast.hours.filter((h) => Date.parse(h.time) > from);
  // A day either side, because a day in Hawaii or New Zealand isn't one in UTC.
  const days = [-1, 0, 1, 2, 3].flatMap((d) => daylight(v.latitude!, v.longitude!, new Date(Date.now() + d * 24 * HOUR).toISOString().slice(0, 10)) ?? []);
  const lit = (t: number) => days.some((d) => t >= Date.parse(d.sunrise) && t <= Date.parse(d.sunset));
  return {
    venue_id: v.id, name: v.name, forecast_from: at, altitude_m: forecast.altitude_m,
    daylight: days.filter((d) => Date.parse(d.sunset) > Date.now()).slice(0, 2),
    best_time: bestTime(hours, lit),
    /** How much rain the ground has had, where a national gauge is close enough. */
    ground: rain,
    /** Official warnings in force nearby. Null where we have nobody to ask, or they didn't answer. */
    alerts: alerts && alerts.filter((a) => !a.until || Date.parse(a.until) > Date.now()),
    hours: hours.map((h) => ({ ...h, warnings: warnings(h), carry_percent: h.temp_c === null ? null : airEffect(h.temp_c, forecast.altitude_m ?? 0) })),
    attribution: [source, ...(gauges && (rain || (england && alerts?.length)) ? [gauges] : [])].map((x) => ({ source_id: x.id, name: x.name, licence: x.licence, attribution: x.attribution, terms_url: x.terms_url })),
  };
}
