/** Weather through the year, height, kitchens and recalls. Every venue and figure here is made up. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { D1Adapter } from "../src/lib/db.js";
import { airportsFor, blockOf, CLIMATE, FINE, climateCell, climbsAt, HEIGHT, HYGIENE, kitchensAt, nearest, readRecalls, readUkRecalls, RECALLS, RECALLS_UK, refreshRecalls, type Airport, type Kitchen, landInWords, type Spot } from "../src/services/places.js";
import { groundOf, GROUNDS, isOn, points, sameClub, type Ground } from "../src/services/grounds.js";
import { ADMIN, fixtureSource, harness, post, seedVenue, VIEWER, type Harness } from "./helpers.js";

const LAT = 51.123, LON = -0.5;
const year = [[40, 45, 70, 100, 140, 170, 190, 190, 160, 120, 80, 50], [70, 80, 110, 150, 190, 220, 240, 240, 200, 150, 100, 70], [10, 10, 30, 50, 90, 120, 140, 140, 110, 80, 50, 20], [70, 50, 45, 45, 45, 45, 45, 50, 50, 70, 75, 75], [50, 50, 45, 40, 38, 35, 35, 35, 38, 42, 45, 48], [230, 230, 240, -1, 240, 240, 250, 250, 240, 230, 230, 230], [11, 10, 7, 3, 0, 0, 0, 0, 0, 1, 5, 9]];
const kitchen = (name: string, dLat = 0, rating = "5"): Kitchen => [name, LAT + dLat, LON, rating, "2026-03-01", 123, "FHRS"];

describe("finding what's near", () => {
  it("names squares and cells the same way the files do", () => {
    expect([blockOf(5, 56.3, -2.8), blockOf(5, -33.9, 151.2), blockOf(2, 0.5, -0.5)]).toEqual(["55,-5", "-35,150", "0,-2"]);
    expect(climateCell(56.34, -2.8)).toBe("293,284"); expect(climateCell(0, 180)).toBe("180,0");
  });
  it("only gives a club its own kitchens", () => {
    const at = (name: string, all: Kitchen[]) => kitchensAt(all, name, LAT, LON).map((k) => k[0]);
    expect(at("Fictional Dunes Golf Club", [kitchen("Fictional Dunes G.C."), kitchen("Imaginary Heath Golf Club", 0.01), kitchen("Golf Club Restaurant", 0.002), kitchen("Golf Club Bar", 0.02), kitchen("Fictional Dunes Golf Club", 0.2)])).toEqual(["Fictional Dunes G.C.", "Golf Club Restaurant"]);
  });
  it("reads recalls, and leaves out toys and links that aren't the regulator's", () => {
    const r = (more: object) => ({ RecallNumber: "26-001", RecallDate: "2026-02-03T00:00:00", Title: "Imaginary Carts Recalls Golf Carts", URL: "https://www.cpsc.gov/Recalls/x", Products: [{ Name: "Imaginary golf carts", NumberOfUnits: "About 10" }], Hazards: [{ Name: "The brakes can fail." }], Remedies: [], ...more });
    expect(readRecalls([r({}), r({ Title: "Toy Golf Clubs Recalled" }), r({ URL: "https://elsewhere.example.test/" }), r({ RecallDate: "soon" }), null])).toEqual([{ id: "26-001", country: "US", date: "2026-02-03", title: "Imaginary Carts Recalls Golf Carts", product: "Imaginary golf carts", hazard: "The brakes can fail.", remedy: null, units: "About 10", url: "https://www.cpsc.gov/Recalls/x" }]);
    expect(readRecalls({ error: "down" })).toEqual([]);
    const uk = (more: object) => ({ title: "Product Recall: Imaginary Golf Buggy (2604-0136) ", link: "/product-safety-alerts-reports-recalls/imaginary-buggy", public_timestamp: "2026-04-22T12:55:00Z", description: "It can tip over. ", ...more });
    expect(readUkRecalls({ results: [uk({}), uk({ title: "Product Safety Report: Imaginary Phone Charger (2208-0389)" }), uk({ link: "//elsewhere.example.test/x" }), null] }))
      .toEqual([{ id: "2604-0136", country: "GB", date: "2026-04-22", title: "Product Recall: Imaginary Golf Buggy (2604-0136)", product: "Imaginary Golf Buggy", hazard: "It can tip over.", remedy: null, units: null, url: "https://www.gov.uk/product-safety-alerts-reports-recalls/imaginary-buggy" }]);
  });
});

/** A square of land, `size` hundred-thousandths of a degree a side, from its south-west corner. */
const square = (lat: number, lon: number, size: number) => [Math.round(lat * 1e5), Math.round(lon * 1e5), size, 0, 0, size, -size, 0, 0, -size];
const land = (name: string | null, lat = LAT - 0.005, lon = LON - 0.005, holes: number[][] = []): Ground => [name, 60, [[square(lat, lon, 1000), ...holes]], [[LAT, LON - 0.005, 1], [LAT, LON + 0.005, 0]]];

describe("the land a course is on", () => {
  it("reads an outline back, and knows inside from outside and from a hole in the middle", () => {
    expect(points(square(LAT, LON, 1000))).toEqual([[51.123, -0.5], [51.133, -0.5], [51.133, -0.49], [51.123, -0.49], [51.123, -0.5]]);
    const g = land("Fictional Links", undefined, undefined, [square(LAT + 0.002, LON + 0.002, 100)]);
    expect([isOn(g, LAT, LON), isOn(g, LAT + 0.0025, LON + 0.0025), isOn(g, LAT + 0.02, LON), isOn(g, LAT, LON - 0.006)]).toEqual([true, false, false, false]);
  });
  it("only gives a venue its own land", () => {
    const g = land("Fictional Dunes Golf Course"), bare = land(null), edge = LON + 0.005, off = (m: number) => edge + m / 69_800;
    const at = (all: Ground[], name: string, lon: number) => groundOf(all, name, LAT, lon) !== null;
    expect(at([g], "Another Name Entirely", LON)).toBe(true); // it's standing on it
    expect(at([g], "Fictional Dunes Golf Club", off(300))).toBe(true); // over the road, same name
    expect(at([g], "Imaginary Heath Golf Club", off(40))).toBe(false); // next door, someone else's
    expect(at([g], "Fictional Dunes Golf Club", off(1500))).toBe(false);
    expect([sameClub("Imaginary Common Golf Club", "Royal Imaginary Golf Course"), sameClub("Golf Club", "Golf Course"), sameClub("Imaginary Links 1889", "Imaginary Park Golf Course"), sameClub("Golf d'Imaginaire", "Golf Club Imaginaire")]).toEqual([false, false, true, true]);
    expect([at([bare], "Imaginary Heath Golf Club", off(40)), at([bare], "Imaginary Heath Golf Club", off(300))]).toEqual([true, false]);
  });
});

describe("a venue's surroundings", () => {
  let h: Harness, id: string, db: D1Adapter;
  const get = () => h.json(`/v1/venues/${id}/place`, { token: h.tokens.read_api });
  const put = (kind: string, block: string, source: string, data: unknown) => h.db.run("INSERT OR REPLACE INTO place_blocks (kind, block, source, json, at) VALUES (?, ?, ?, ?, '2026-12-26')", [kind, block, source, JSON.stringify(data)]);
  const approve = async (name: string) => { const s = (await h.json("/admin/api/sources", { ...post({ ...fixtureSource, name }), as: ADMIN })).body.id; await h.json(`/admin/api/sources/${s}/review`, { ...post({ status: "approved" }), as: ADMIN }); };
  beforeAll(async () => {
    h = await harness(); db = new D1Adapter(h.env.CORE_DB); id = (await seedVenue(h)).venueId;
    await h.db.run("UPDATE venues SET latitude = ?, longitude = ?, country_code = 'GB' WHERE id = ?", [LAT, LON, id]);
    await put("climate", blockOf(5, LAT, LON), CLIMATE, { [climateCell(LAT, LON)]: year });
    await put("height", blockOf(5, LAT, LON), HEIGHT, { "51.12,-0.5": [84, 31], "51.2,-0.5": [9, 1] });
    await put("hygiene", blockOf(2, LAT, LON), HYGIENE, [kitchen("Fictional Links Golf Club", 0, "4")]);
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(() => h.stop());

  it("shows nothing from a source nobody has approved", async () => {
    expect((await get()).body).toMatchObject({ venue_id: id, altitude_m: null, climate: null, hygiene: [], attribution: [] });
  });
  it("gives the year, the height and the kitchen, each with its credit", async () => {
    for (const s of [CLIMATE, HEIGHT, HYGIENE]) await approve(s);
    const b = (await get()).body;
    expect(b).toMatchObject({ altitude_m: 84, relief_m: 31, hygiene: [{ name: "Fictional Links Golf Club", rating: "4", out_of: 5, url: "https://ratings.food.gov.uk/business/123" }] });
    expect(b.climate.months).toHaveLength(12);
    expect(b.climate.months[6]).toMatchObject({ month: 7, high_c: 24, low_c: 14, rain_mm: 45, wind_ms: 3.5, wind_from_deg: 250 });
    expect(b.climate.months[3].wind_from_deg).toBeNull();
    expect(b.climate.best_in_words).toMatch(/^(April|May|June) to (September|October)$/);
    expect(b.attribution.map((a: { name: string }) => a.name)).toEqual([CLIMATE, HEIGHT, HYGIENE]);
    expect((await h.json(`/admin/api/venues/${id}/place`, { as: VIEWER })).status).toBe(200);
    expect((await h.json("/v1/venues/nope/place", { token: h.tokens.read_api })).status).toBe(404);
  });
  it("uses closer figures for a hill or a valley, and keeps the wind from the wider ones", async () => {
    await approve(FINE);
    await put("fine", blockOf(2, LAT, LON), FINE, { "51.124,-0.501": [year[0]!.map((x) => x - 50), year[1]!.map((x) => x - 50), year[2]!.map((x) => x - 50), year[3]!.map((x) => x * 2), year[6]] });
    const b = (await get()).body;
    expect(b.climate).toMatchObject({ exact: true }); expect(b.climate).not.toHaveProperty("closer");
    expect(b.climate.months[6]).toMatchObject({ high_c: 19, low_c: 9, rain_mm: 90, wind_ms: 3.5 });
    expect(b.attribution.map((a: { name: string }) => a.name)).toContain(FINE);
    await h.db.run("DELETE FROM place_blocks WHERE kind = 'fine'");
    expect((await get()).body.climate).toMatchObject({ exact: false });
  });
  it("looks for recalls once a week, and keeps the old list if the answer comes back empty", async () => {
    let body: unknown = [{ RecallNumber: "26-1", RecallDate: "2026-02-03", Title: "Imaginary Golf Carts Recalled", URL: "https://www.cpsc.gov/x" }], calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => { calls++; return Response.json(body); }));
    expect(await refreshRecalls(db)).toBeNull(); expect(calls).toBe(0);
    await approve(RECALLS);
    expect(await refreshRecalls(db)).toBe("Found 1 golf recall");
    expect(await refreshRecalls(db)).toBeNull(); expect(calls).toBe(1);
    await h.db.run("UPDATE place_blocks SET at = '2026-01-01T00:00:00Z' WHERE kind = 'recalls'", []); body = [];
    expect(await refreshRecalls(db)).toBe("Checked for recalls, none new");
    expect((await h.json("/v1/recalls?q=imaginary", { token: h.tokens.read_api })).body).toMatchObject({ data: [{ id: "26-1" }], attribution: [{ name: RECALLS }] });
    await approve(RECALLS_UK);
    body = { results: [{ title: "Product Recall: Imaginary Golf Buggy (2604-0136)", link: "/product-safety-alerts-reports-recalls/x", public_timestamp: "2026-04-22T12:55:00Z", description: "It can tip over." }] };
    expect(await refreshRecalls(db)).toBe("Found 1 golf recall"); expect(await refreshRecalls(db)).toBeNull();
    expect((await h.json("/v1/recalls", { token: h.tokens.read_api })).body).toMatchObject({ data: [{ id: "2604-0136", country: "GB" }, { id: "26-1", country: "US" }], attribution: [{ name: RECALLS }, { name: RECALLS_UK }] });
    expect((await h.json("/v1/recalls?q=nothing", { token: h.tokens.read_api })).body.data).toEqual([]);
  });
  it("finds the climb on each mapped hole, in whichever square the map was filed", async () => {
    const osm = new D1Adapter(h.env.OSM_DB);
    await osm.run("INSERT INTO osm_heights (block, json) VALUES (?, ?)", [blockOf(5, 54.99, 0.01), JSON.stringify({ "way/1": [30, 12, [4, null, -7]] })]);
    expect(await climbsAt(osm, 55.0, 0.0, ["way/1", "way/2"])).toEqual({ "way/1": [30, 12, [4, null, -7]] });
  });

  it("gives a course its outline and entrances, and says which course somebody is standing on", async () => {
    const here = async (at: string) => h.json(`/v1/here?at=${at}`, { token: h.tokens.read_api });
    expect((await here(`${LAT},${LON}`)).body).toMatchObject({ on_course: null, venue_id: null, venues: [{ venue_id: id }], attribution: [] });
    await put("grounds", blockOf(0.5, LAT, LON), GROUNDS, [land("Fictional Links")]);
    expect((await get()).body.grounds).toBeNull();
    await approve(GROUNDS);
    const { grounds, attribution } = (await get()).body;
    expect(grounds).toMatchObject({ hectares: 60, source: GROUNDS, outline: { type: "MultiPolygon" }, entrances: [{ latitude: LAT, longitude: LON - 0.005, by_car: true }, { by_car: false }] });
    expect(grounds.outline.coordinates[0][0][0]).toEqual([LON - 0.005, 51.118]); expect(attribution.map((a: { name: string }) => a.name)).toContain(GROUNDS);
    expect((await here(`${LAT + 0.003},${LON + 0.003}`)).body).toMatchObject({ on_course: true, venue_id: id, venues: [{ venue_id: id }], attribution: [{ name: GROUNDS }] });
    expect((await here(`${LAT + 0.02},${LON}`)).body).toMatchObject({ on_course: false, venue_id: null, venues: [{ venue_id: id }] });
    // A map with only some courses on it can't say somebody isn't on one, and an old map only speaks when the newer one has nothing.
    const some = "Fictional map of some courses";
    await put("grounds", blockOf(0.5, LAT, LON), some, []); await approve(some);
    expect((await here(`${LAT + 0.02},${LON}`)).body).toMatchObject({ on_course: null, attribution: [] });
    await put("grounds_old", blockOf(0.5, LAT, LON), some, [[...land(null), 1989]]);
    expect((await here(`${LAT},${LON}`)).body).toMatchObject({ on_course: true, venue_id: id, attribution: [{ name: some }] });
    expect((await get()).body.grounds).toMatchObject({ drawn: 1989, source: some });
    for (const bad of ["", "51", "95,0", "a,b"]) expect((await here(bad)).status).toBe(400);
  });
});
describe("what's nearby", () => {
  const spots: Spot[] = [["s", "Fictional Inn", 55.001, 0, "inn.example.test"], ["s", "Far Hotel", 55.2, 0, null], ["t", "Madeup Halt", 55.02, 0, null], ["t", "Madeup Central", 55.03, 0, null], ["g", "Imaginary Golf Shop", 55.1, 0.1, null], ["r", "Pretend Range", 55.05, 0, null]];
  it("takes the closest few of each kind, and none that are too far", () => {
    expect(nearest(spots, 55, 0)).toEqual({
      s: [{ name: "Fictional Inn", km: 0.1, url: "https://inn.example.test" }], t: [{ name: "Madeup Halt", km: 2.2, url: null }], g: [{ name: "Imaginary Golf Shop", km: 12.8, url: null }], r: [{ name: "Pretend Range", km: 5.6, url: null }], i: [],
    });
  });
  it("names the nearest airport, and a big one when it's in reach", () => {
    const air: Airport[] = [["Little Field", "AAA", 55.1, 0, 300], ["Big City", "BBB", 55.6, 0, 40000], ["Huge Hub", "CCC", 57, 0, 90000]];
    expect(airportsFor(air, 55, 0).map((a) => a.code)).toEqual(["AAA", "BBB"]);
    expect(airportsFor(air, 55.6, 0).map((a) => a.code)).toEqual(["BBB"]);
    expect(airportsFor(air, 0, 0)).toEqual([]);
  });
});
describe("the setting", () => {
  it("says what the ground around a club is like", () => {
    expect(landInWords([4, 78, 0, 10, 3, 5, 0.3])).toBe("By the sea, open");
    expect(landInWords([64, 30, 0, 6, 0, 0, null])).toBe("Wooded");
    expect(landInWords([12, 30, 0, 55, 0, 3, 20])).toBe("Built up around");
    expect(landInWords([18, 60, 20, 2, 0, 0, 8.1])).toBe("Mostly open");
  });
});
describe("when to play", () => {
  it("puts the best places in a month first, and says their best months", async () => {
    const h = await harness();
    try {
      const flat = (s: number[]) => s.map((x) => [x, 20, 50, 4, 12]);
      const s = (await h.json("/admin/api/sources", { ...post({ ...fixtureSource, name: CLIMATE }), as: ADMIN })).body.id;
      await h.json(`/admin/api/sources/${s}/review`, { ...post({ status: "approved" }), as: ADMIN });
      const areas = [["Fictional North", "GB", 20, flat([0, 0, 20, 50, 80, 85, 85, 80, 70, 40, 10, 0])], [null, "ZZ", 16, flat([90, 90, 85, 60, 40, 30, 30, 30, 40, 70, 85, 90])]];
      await h.env.CORE_DB.prepare("INSERT INTO place_blocks (kind, block, source, json, at) VALUES ('areas', 'all', ?, ?, '2026-01-01')").bind(CLIMATE, JSON.stringify(areas)).run();
      const jan = (await h.json("/admin/api/when-to-play?month=1", { as: VIEWER })).body;
      expect(jan.data.map((a: { country_code: string }) => a.country_code)).toEqual(["ZZ", "GB"]);
      expect(jan.data[1]).toMatchObject({ name: "Fictional North", courses: 20, best_in_words: "May to September" });
      expect(jan.data[0].best_in_words).toBe("November to March");
      expect((await h.json("/admin/api/when-to-play?month=7&country=gb", { as: VIEWER })).body.data).toHaveLength(1);
      expect((await h.json("/admin/api/when-to-play?month=13", { as: VIEWER })).status).toBe(400);
    } finally { await h.stop(); }
  });
});
