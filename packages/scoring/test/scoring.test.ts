import { describe, expect, it } from "vitest";
import { airEffect, courseHandicap, playingHandicap, playsLike, roundHalfUp, scoreRound, strokesPerHole } from "../src/index.js";

const tee = { par: 72, course_rating: 71.2, slope_rating: 128 };
const card = Array.from({ length: 18 }, (_, i) => ({ number: i + 1, par: 4, stroke_index: i + 1 }));

describe("handicaps", () => {
  it("rounds .5 up, for plus handicaps too", () => {
    expect([roundHalfUp(1.5), roundHalfUp(-1.5), roundHalfUp(-0.4), roundHalfUp(2.49)]).toEqual([2, -1, 0, 2]);
  });
  it("uses slope, rating and par", () => {
    expect(courseHandicap(15.4, tee)).toBe(17); // 15.4 x 128/113 - 0.8 = 16.64
    expect(courseHandicap(-2.0, tee)).toBe(-3); // -2.27 - 0.8 = -3.07
  });
  it("applies the allowance to the unrounded figure", () => {
    expect(playingHandicap(15.4, tee, 0.95)).toBe(16); // 16.64 x 0.95 = 15.81
  });
  it("halves the index for nine holes", () => {
    expect(courseHandicap(15.5, { par: 36, course_rating: 35.6, slope_rating: 113 }, 9)).toBe(7); // 7.75 to 7.8, less 0.4
  });
  it("refuses impossible slopes, indexes and allowances", () => {
    expect(() => courseHandicap(10, { ...tee, slope_rating: 0 })).toThrow(/slope/);
    expect(() => courseHandicap(60, tee)).toThrow(/index/);
    expect(() => playingHandicap(10, tee, 0)).toThrow(/allowance/);
  });
});

describe("strokes", () => {
  it("gives strokes from the hardest hole, twice round above 18", () => {
    expect(strokesPerHole(20, card)).toEqual([2, 2, ...new Array(16).fill(1)]);
  });
  it("takes strokes back from the easiest hole for a plus handicap", () => {
    expect(strokesPerHole(-2, card)).toEqual([...new Array(16).fill(0), -1, -1]);
  });
  it("works for nine holes with odd indexes only", () => {
    expect(strokesPerHole(3, [1, 3, 5, 7, 9, 11, 13, 15, 17].map((stroke_index) => ({ stroke_index })))).toEqual([1, 1, 1, 0, 0, 0, 0, 0, 0]);
  });
  it("refuses a card with a repeated stroke index", () => {
    expect(() => strokesPerHole(5, [{ stroke_index: 1 }, { stroke_index: 1 }])).toThrow(/stroke_index/);
  });
});

describe("rounds", () => {
  it("scores 36 points for playing to handicap", () => {
    const r = scoreRound(18, card, new Array(18).fill(5));
    expect([r.gross, r.net, r.points]).toEqual([90, 72, 36]);
  });
  it("caps a bad hole at net double bogey and never goes below 0 points", () => {
    const r = scoreRound(18, card, [12, ...new Array(17).fill(5)]);
    expect([r.points, r.adjusted_gross, r.gross]).toEqual([34, 92, 97]);
  });
  it("keeps points but no net score when a hole was picked up", () => {
    const r = scoreRound(18, card, [null, ...new Array(17).fill(5)]);
    expect([r.points, r.net, r.gross, r.adjusted_gross]).toEqual([34, null, null, null]);
  });
});

describe("warm and thin air", () => {
  it("fits Titleist's altitude rule, and TrackMan's 1.3 to 1.7 yards for ten degrees Fahrenheit", () => {
    expect(airEffect(20)).toBe(0);
    expect(airEffect(20, 304.8)).toBeCloseTo(1.2, 1);
    expect(airEffect(20, 1524)).toBeGreaterThan(5); expect(airEffect(20, 1524)).toBeLessThan(6);
    const yards = (playsLike(250, { temp_c: 0 }).air_yards - playsLike(250, { temp_c: 100 / 1.8 }).air_yards) / 10;
    expect(yards).toBeGreaterThan(1.3); expect(yards).toBeLessThan(1.7);
  });
});

describe("plays like", () => {
  it("adds climb and a headwind, and gives back less for a tailwind", () => {
    expect(playsLike(150, { rise_m: 9.144 }).plays_like_yards).toBe(160);
    expect(playsLike(150, { wind_ms: 4.4704, wind_from_deg: 0, shot_deg: 0 }).wind_yards).toBe(15);
    expect(playsLike(200, { wind_ms: 4.4704, wind_from_deg: 180, shot_deg: 0 }).wind_yards).toBe(-10);
    expect(playsLike(150, { wind_ms: 4.4704, wind_from_deg: 90, shot_deg: 0 }).plays_like_yards).toBe(150);
  });
});
