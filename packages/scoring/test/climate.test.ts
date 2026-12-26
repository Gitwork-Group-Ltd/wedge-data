import { describe, expect, it } from "vitest";
import { daylightHours, monthsInWords, playScore, yearOfGolf, type MonthIn } from "../src/index.js";

const month = (mean_c: number, more: Partial<MonthIn> = {}): MonthIn => ({ mean_c, high_c: mean_c + 4, low_c: mean_c - 4, rain_mm: 40, wind_ms: 4, wind_from_deg: 240, frost_days: 0, ...more });

describe("the golfing year", () => {
  it("knows how long the days are", () => {
    expect(daylightHours(0, 3)).toBeCloseTo(12.1, 0);
    expect(daylightHours(56, 6)).toBeGreaterThan(17); expect(daylightHours(56, 12)).toBeLessThan(7.5);
    expect([daylightHours(80, 6), daylightHours(80, 12)]).toEqual([24, 0]);
    expect(daylightHours(-56, 12)).toBeCloseTo(daylightHours(56, 6), 0);
  });
  it("marks down cold, heat, rain, wind, frost and dark", () => {
    const nice = playScore(month(20), 14, 30);
    expect(nice).toBeGreaterThan(85);
    for (const [m, light] of [[month(2), 14], [month(36), 14], [month(20, { rain_mm: 250 }), 14], [month(20, { wind_ms: 9 }), 14], [month(20, { frost_days: 20 }), 14], [month(20), 8]] as const) expect(playScore(m, light, 30)).toBeLessThan(nice);
  });
  it("picks the best months, on either side of the equator, and none where there aren't any", () => {
    const north = [3, 4, 7, 10, 15, 19, 21, 21, 17, 12, 7, 4].map((t) => month(t));
    expect(monthsInWords(yearOfGolf(52, north).best)).toMatch(/^(April|May|June) to (September|October)$/);
    const south = [...north.slice(6), ...north.slice(0, 6)];
    expect(yearOfGolf(-37, south).best).toContain(1);
    expect(yearOfGolf(75, north.map(() => month(-20))).best).toEqual([]);
  });
  it("says a run of months in words", () => {
    expect([[5, 6, 7], [1, 2, 11, 12], [4], [4, 5], [4, 5, 9, 10], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]].map(monthsInWords)).toEqual(["May to July", "November to February", "April", "April and May", "April and May, September and October", "Any time of year"]);
  });
});
