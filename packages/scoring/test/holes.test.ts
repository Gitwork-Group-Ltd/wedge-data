import { describe, expect, it } from "vitest";
import { guideFor, summary, type MapHoleIn } from "../src/index.js";

/** Fictional ground near nowhere in particular: metres east and north, turned into the map's own line format. */
const LAT = 10, LON = 20, kx = 111_320 * Math.cos((LAT * Math.PI) / 180), ky = 110_574;
const line = (pts: [number, number][]) => {
  let out = "", la = 0, lo = 0;
  const put = (v: number) => { let n = v < 0 ? ~(v << 1) : v << 1; while (n >= 32) { out += String.fromCharCode((32 | (n & 31)) + 63); n >>= 5; } out += String.fromCharCode(n + 63); };
  for (const [e, n] of pts) { const a = Math.round((LAT + n / ky) * 1e5), o = Math.round((LON + e / kx) * 1e5); put(a - la); put(o - lo); la = a; lo = o; }
  return out;
};
const block = (e: number, n: number, w: number, h = w) => line([[e - w / 2, n - h / 2], [e + w / 2, n - h / 2], [e + w / 2, n + h / 2], [e - w / 2, n + h / 2]]);
const hole = (n: number, par: number | null, si: number | null, pts: [number, number][]): MapHoleIn => ({ n, ref: String(n), par, si, course: null, line: line(pts) });

const HOLES = [hole(1, 4, 5, [[0, 0], [0, 360]]), hole(2, 5, 1, [[200, 400], [200, 150], [400, 0]]), hole(3, 3, 9, [[500, 0], [500, 150]])];
const SHAPES = {
  tee: [block(0, 0, 8), block(0, 40, 8), block(3, 44, 6), block(200, 400, 8), block(500, 0, 8)],
  green: [block(0, 360, 20, 30), block(400, 0, 20), block(500, 150, 24)],
  bunker: [block(20, 200, 8), block(18, 355, 8), block(900, 900, 8)],
  water: [block(500, 75, 60, 40)],
};

describe("a hole worked out from its map", () => {
  const [one, two, three] = guideFor(HOLES, SHAPES) as [ReturnType<typeof guideFor>[number], ReturnType<typeof guideFor>[number], ReturnType<typeof guideFor>[number]];
  const near = (a: number | undefined, b: number, by = 3) => expect(Math.abs((a ?? NaN) - b)).toBeLessThanOrEqual(by);

  it("measures from every tee, and counts tees side by side once", () => {
    near(one.length_m, 360); expect(one.tees_m).toHaveLength(2); near(one.tees_m[0], 360); near(one.tees_m[1], 318, 5);
    expect(one.bearing).toBe(0);
  });
  it("sizes the green along the way it's played", () => { near(one.green!.depth_m, 30); near(one.green!.width_m, 20); near(one.green!.area_m2, 600, 60); });
  it("gives a bunker to the nearest hole only, and leaves out one that's nowhere near", () => { expect(one.bunkers).toEqual({ fairway: 1, green: 1 }); expect(two.bunkers).toEqual({ fairway: 0, green: 0 }); });
  it("finds the bend, which way and how far", () => { expect(two.dogleg!.way).toBe("left"); near(two.dogleg!.at_m, 250); expect(two.dogleg!.degrees).toBeGreaterThanOrEqual(40); expect(one.dogleg).toBeNull(); });
  it("says how far it is to clear water on the line, and leaves other holes dry", () => { near(three.water!.carry_m ?? undefined, 95, 7); expect(one.water).toBeNull(); expect(three.dogleg).toBeNull(); });
  it("adds up, and only gives a par when every hole has one", () => {
    expect(summary([one, two, three])).toMatchObject({ holes: 3, par: 12, hardest: 2 });
    expect(summary(guideFor([...HOLES, hole(4, null, null, [[0, 0], [0, 100]])], SHAPES)).par).toBeNull();
  });
  it("takes the rise of each green when it's known", () => expect(guideFor(HOLES, SHAPES, [4, null, -2]).map((h) => h.climb_m)).toEqual([4, null, -2]));
  it("copes with empty, broken and stray lines", () => {
    expect(guideFor([], {})).toEqual([]);
    expect(guideFor([{ ...HOLES[0]!, line: "" }, HOLES[1]!, hole(9, 4, 1, [[0, 0], [5, 5]])], {}).map((h) => h.tees_m)).toEqual([[], [], []]);
    expect(() => guideFor([{ ...HOLES[0]!, line: "~~~~~" }], { green: ["~~", ""] })).not.toThrow();
  });
});
