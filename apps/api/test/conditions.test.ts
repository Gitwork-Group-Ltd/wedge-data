import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { bestTime, daylight, RAIN, readFloods, readMetNorway, readRain, readUsAlerts, readUsWeather, warnings, type Hour } from "../src/services/conditions.js";
import { ADMIN, fixtureSource, harness, post, seedVenue, VIEWER, type Harness } from "./helpers.js";

const HOUR = 3_600_000;
const met = (from: number, over: (i: number) => object = () => ({})) => ({ geometry: { coordinates: [0.5, 51, 30] }, properties: { timeseries: Array.from({ length: 60 }, (_, i) => ({
  time: new Date(from + i * HOUR).toISOString(),
  data: { instant: { details: { air_temperature: 15, wind_speed: 4, wind_from_direction: 225, relative_humidity: 80, ...over(i) } }, ...(i < 55 ? { next_1_hours: { summary: { symbol_code: i === 3 ? "rainandthunder" : "cloudy" }, details: { precipitation_amount: 0.2 } } } : { next_6_hours: {} }) },
})) } });

describe("reading a forecast", () => {
  it("takes the hourly part of MET Norway's answer, two days at most", () => {
    const f = readMetNorway(met(Date.UTC(2026, 5, 1)));
    expect(f).toMatchObject({ altitude_m: 30 }); expect(f.hours).toHaveLength(48);
    expect(f.hours[3]).toMatchObject({ temp_c: 15, wind_ms: 4, wind_from_deg: 225, rain_mm: 0.2, gust_ms: null, thunder: true });
    expect(readMetNorway({ nonsense: true })).toEqual({ altitude_m: null, hours: [] });
  });
  it("turns the US service's words into numbers", () => {
    const p = { startTime: "2026-06-01T09:00:00-04:00", temperature: 68, temperatureUnit: "F", windSpeed: "10 to 15 mph", windDirection: "SW", probabilityOfPrecipitation: { value: 30 }, relativeHumidity: { value: 55 }, shortForecast: "Chance Thunderstorms" };
    expect(readUsWeather({ properties: { elevation: { value: 100 }, periods: [p, { ...p, windSpeed: "", windDirection: "" }] } })).toMatchObject({ altitude_m: 100, hours: [{ time: "2026-06-01T13:00:00.000Z", temp_c: 20, wind_ms: 4.5, gust_ms: 6.7, wind_from_deg: 225, rain_mm: null, rain_chance: 30, thunder: true }, { wind_ms: null, wind_from_deg: null }] });
  });
  it("knows when the sun is up", () => {
    // Greenwich on the winter solstice: 08:04 and 15:53. Tolerance of three minutes.
    const near = (iso: string, want: string) => expect(Math.abs(Date.parse(iso) - Date.parse(want))).toBeLessThan(3 * 60_000);
    const d = daylight(51.48, 0, "2026-12-21")!;
    near(d.sunrise, "2026-12-21T08:04:00Z"); near(d.sunset, "2026-12-21T15:53:00Z");
    // Sydney's day starts the evening before in UTC: 05:41 and 20:05 local.
    const s = daylight(-33.87, 151.21, "2026-12-21")!;
    near(s.sunrise, "2026-12-20T18:41:00Z"); near(s.sunset, "2026-12-21T09:05:00Z");
    expect(daylight(80, 0, "2026-12-21")).toBeNull();
  });
  it("adds up a rain gauge, and won't guess when readings are missing", () => {
    const now = Date.UTC(2026, 11, 23, 12);
    const csv = (n: number, mm = "0.20") => ["dateTime,measure,value", ...Array.from({ length: n }, (_, i) => `${new Date(now - i * 900_000).toISOString()},http://x.test/m,${i === 5 ? "900" : mm}`)].join("\n");
    expect(readRain(csv(670), now)).toEqual({ last_24h_mm: 19.2, last_7d_mm: 133.8 });
    expect(readRain(csv(500), now)).toBeNull(); expect(readRain("", now)).toBeNull();
  });
  it("takes warnings still in force, worst first", () => {
    const f = (o: object) => ({ severity: "Flood alert", severityLevel: 3, floodAreaID: "113MADEUP", description: "Madeup coast", timeMessageChanged: "2026-12-24T12:12:00", ...o });
    expect(readFloods({ items: [f({}), f({ severityLevel: 4 }), f({ floodAreaID: "../x" }), f({ severity: "Severe flood warning", severityLevel: 1 }), null] }).map((a) => [a.level, a.title, a.area])).toEqual([["severe", "Severe flood warning", "Madeup coast"], ["watch", "Flood alert", "Madeup coast"]]);
    const now = Date.UTC(2026, 5, 1), u = (o: object) => ({ properties: { status: "Actual", messageType: "Alert", severity: "Severe", event: "Severe Thunderstorm Warning", areaDesc: "Madeup County", onset: "2026-06-01T01:00:00-04:00", ends: "2026-06-02T00:00:00Z", ...o } });
    expect(readUsAlerts({ features: [u({}), u({ status: "Test" }), u({ messageType: "Cancel" }), u({ ends: "2026-05-31T00:00:00Z" }), u({ severity: "Minor" }), u({ event: "Flood Watch", severity: "Moderate", ends: null })] }, now)).toMatchObject([
      { kind: "weather", level: "warning", from: "2026-06-01T05:00:00.000Z", until: "2026-06-02T00:00:00.000Z" }, { kind: "flood", level: "watch", until: null }]);
    expect([readFloods(null), readUsAlerts({ nonsense: 1 })]).toEqual([[], []]);
  });
  it("picks the calmest four hours of daylight, and never one with lightning or frost", () => {
    const at = Date.UTC(2026, 5, 1, 6);
    const h = (i: number, over: Partial<Hour> = {}): Hour => ({ time: new Date(at + i * HOUR).toISOString(), temp_c: 16, wind_ms: 6, gust_ms: null, wind_from_deg: 0, rain_mm: 0, rain_chance: null, humidity: null, uv: null, thunder: false, ...over });
    const day = (o: Record<number, Partial<Hour>>) => Array.from({ length: 12 }, (_, i) => h(i, o[i]));
    const calm = Object.fromEntries([4, 5, 6, 7].map((i) => [i, { wind_ms: 1 }]));
    expect(bestTime(day(calm), () => true)).toEqual({ from: "2026-06-01T10:00:00.000Z", to: "2026-06-01T14:00:00.000Z" });
    expect(bestTime(day({ ...calm, 5: { wind_ms: 1, thunder: true } }), () => true)!.from).not.toBe("2026-06-01T10:00:00.000Z");
    expect(bestTime(day({}), () => false)).toBeNull();
    expect(bestTime(Array.from({ length: 12 }, (_, i) => h(i, { temp_c: 0 })), () => true)).toBeNull();
    expect(warnings(h(0, { temp_c: 0, wind_ms: 12, thunder: true, rain_mm: 3 }))).toEqual(["lightning", "frost", "strong wind", "heavy rain"]);
  });
});

describe("conditions at a venue", () => {
  let h: Harness, ids: Awaited<ReturnType<typeof seedVenue>>, asked: { url: string; ua: string }[], fail = false;
  const get = () => h.json(`/v1/venues/${ids.venueId}/conditions`, { token: h.tokens.read_api });
  beforeAll(async () => {
    h = await harness(); ids = await seedVenue(h);
    await h.db.run("UPDATE venues SET latitude = 51.123456, longitude = 0.5", []);
  });
  beforeEach(() => {
    asked = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => { asked.push({ url, ua: new Headers(init.headers).get("user-agent")! }); return fail ? new Response("", { status: 500 }) : Response.json(met(Math.floor(Date.now() / HOUR) * HOUR)); }));
  });
  afterEach(() => { vi.unstubAllGlobals(); fail = false; });
  afterAll(() => h.stop());

  it("asks nobody until someone approves the forecast's terms", async () => {
    expect((await get()).body.error).toMatchObject({ code: "not_switched_on" });
    expect(asked).toEqual([]);
  });

  it("asks once, says who it is, and keeps the answer", async () => {
    const s = (await h.json("/admin/api/sources", { ...post({ ...fixtureSource, name: "MET Norway" }), as: ADMIN })).body.id;
    await h.json(`/admin/api/sources/${s}/review`, { ...post({ status: "approved" }), as: ADMIN });
    const a = (await get()).body;
    expect(asked).toEqual([{ url: "https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=51.1235&lon=0.5", ua: "golf-data-hub/1.0 hub.example.test" }]);
    expect(a).toMatchObject({ venue_id: ids.venueId, altitude_m: 30, ground: null, attribution: [{ name: "MET Norway" }] });
    expect(a.hours[0]).toMatchObject({ temp_c: 15, wind_ms: 4, warnings: [] }); expect(a.hours[0].carry_percent).toBeLessThan(0);
    expect(a.daylight.length).toBeGreaterThan(0);
    await get();
    expect((await h.json(`/admin/api/venues/${ids.venueId}/conditions`, { as: VIEWER })).status).toBe(200);
    expect(asked).toHaveLength(1);
  });

  it("adds flood warnings in England, and says so when nobody could be asked", async () => {
    expect((await get()).body.alerts).toBeNull();
    const s = (await h.json("/admin/api/sources", { ...post({ ...fixtureSource, name: RAIN }), as: ADMIN })).body.id;
    await h.json(`/admin/api/sources/${s}/review`, { ...post({ status: "approved" }), as: ADMIN });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.includes("/floods?") ? { items: [{ severity: "Flood warning", severityLevel: 2, floodAreaID: "113MADEUP", description: "Madeup coast" }] } : { items: [] })));
    expect((await get()).body).toMatchObject({ ground: null, alerts: [{ kind: "flood", level: "warning", area: "Madeup coast" }], attribution: [{ name: "MET Norway" }, { name: RAIN }] });
  });

  it("falls back on this morning's forecast, but not yesterday's", async () => {
    fail = true;
    const age = (hours: number) => h.db.run("UPDATE kept_answers SET at = ? WHERE k LIKE 'weather:%'", [new Date(Date.now() - hours * HOUR).toISOString()]);
    await age(5); expect((await get()).status).toBe(200);
    await age(13); expect(await get()).toMatchObject({ status: 503, body: { error: { code: "forecast_unavailable" } } });
  });

  it("says what a shot plays like", async () => {
    const send = (b: object) => h.json("/v1/plays-like", { ...post(b), token: h.tokens.read_api });
    expect((await send({ yards: 150, wind_ms: 4.4704, wind_from_deg: 0, shot_deg: 0, temp_c: 20 })).body).toMatchObject({ wind_yards: 15, air_yards: 0, plays_like_yards: 165 });
    expect((await send({ yards: 250, altitude_m: 1524 })).body.plays_like_yards).toBe(237);
    for (const bad of [{}, { yards: "150" }, { yards: 150, wind_ms: 5 }, { yards: 150, temp_c: 900 }]) expect((await send(bad)).status).toBe(400);
  });
});
