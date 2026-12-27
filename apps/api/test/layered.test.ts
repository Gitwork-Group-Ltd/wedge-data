import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error plain JavaScript, no types
import { cardProblems, SEARCH_SQL, toCard, wedgeId } from "../scripts/provider-file.mjs";
// @ts-expect-error plain JavaScript, no types
import { linkCourse, TOTALS_SQL } from "../scripts/osm-file.mjs";
// @ts-expect-error plain JavaScript, no types
import { readCsv, toOpenCard } from "../scripts/cards-file.mjs";
// @ts-expect-error plain JavaScript, no types
import { countryCode, decodeLine, grid, inside } from "../scripts/geo.mjs";
import { D1Adapter } from "../src/lib/db.js";
import { ADMIN, fixtureSource, harness, post, VIEWER, type Harness } from "./helpers.js";

// Every club and course here is made up, in the sea off West Africa.
const NOW = "2026-12-23T00:00:00Z";
const SQUARE = "_ibE_ibE_ibE??_ibE~hbE?";

describe("the provider and map layers", () => {
  let h: Harness;
  const view = async (path: string) => h.json(`/admin/api${path}`, { as: VIEWER });
  const approve = async (name: string, kind: string) => {
    const s = await h.json("/admin/api/sources", { ...post({ ...fixtureSource, name, kind, can_redistribute: false }), as: ADMIN });
    const r = await h.json(`/admin/api/sources/${s.body.source?.id ?? s.body.id}/review`, { ...post({ status: "approved" }), as: ADMIN });
    expect(r.status).toBeLessThan(300);
    return s.body.source?.id ?? s.body.id;
  };

  beforeAll(async () => {
    h = await harness();
    const lic = new D1Adapter(h.env.LICENSED_DB!), osm = new D1Adapter(h.env.OSM_DB);
    const club = "INSERT INTO lic_clubs (id, wedge_id, linked, maybe_id, name, norm, country_code, region, locality, latitude, longitude, detail_json, updated_at) VALUES (?, ?, 0, NULL, ?, ?, 'GB', NULL, 'Testham', 0.5, 0.5, ?, ?)";
    await lic.run(club, ["golfapi:1", "w-1", "Imaginary Links", "imaginary links", JSON.stringify({ address: "1 Test Road", postcode: null, website: null, phone: null }), NOW]);
    await lic.run("INSERT INTO lic_courses (id, club_id, name, holes_count, par_total, has_card, greens, card_json, points_json, problems, updated_at) VALUES ('golfapi:11', 'golfapi:1', 'Old', 9, 36, 1, 9, ?, '[[1,1,2,0,0.5,0.5]]', NULL, ?)", [JSON.stringify({ unit: "yards", par: { men: [4], women: [4] }, si: { men: [1], women: [1] }, tees: [] }), NOW]);
    await lic.run(SEARCH_SQL);
    for (const [k, n] of Object.entries({ clubs: 1, linked: 0, courses: 1, cards: 1, greens: 1, "country:GB": 1 })) await lic.run("INSERT INTO lic_totals VALUES (?, ?)", [k, n]);
    await osm.run("INSERT INTO osm_courses (id, wedge_id, name, latitude, longitude, grade, holes, holes_par, holes_si, greens, tees, holes_json, shapes_json, data_date) VALUES ('way/1', 'w-1', 'Imaginary', 0.5, 0.5, 'A', 9, 9, 0, 9, 9, '[]', '{}', '2026-12-14')", []);
    await osm.run("INSERT INTO osm_totals VALUES ('courses', 1), ('holes', 9)", []);
    await osm.run("INSERT INTO open_cards VALUES ('c1', 'w-1', 'way/1', 'East', 'Imaginary Links', 0.5, 0.5, 9, 36, ?, '2026-12-21')", [JSON.stringify({ par: Array(9).fill(4), si: null, tees: [{ name: "Blue", yards: 2700, lengths: Array(9).fill(300), ratings: [] }] })]);
  });
  afterAll(() => h.stop());

  it("shows nothing until the sources are approved", async () => {
    expect((await view("/places?q=imaginary")).body.places).toHaveLength(0);
    expect((await view("/venues/w-1")).status).toBe(404);
    expect((await view("/cards/golfapi:11")).status).toBe(404);
    expect((await view("/map")).body.licensed.clubs).toBe(0);
  });

  it("then finds the club, its card and its map by one Wedge ID", async () => {
    await approve("Fictional provider", "provider_reference");
    await approve("Fictional map", "osm");
    const found = (await view("/places?q=imaginry links")).body, exact = (await view("/places?q=links imaginary")).body, all = (await view("/places?country=GB")).body;
    expect(found.places).toHaveLength(0);
    expect(exact).toMatchObject({ total: 1, suggested: false, places: [{ id: "w-1", licensed: true, cards: 1, greens: 1, version: null }] });
    expect(all.total).toBe(1);
    const venue = (await view("/venues/w-1")).body;
    expect(venue.current).toBeNull();
    expect(venue.licensed.club.address).toBe("1 Test Road");
    expect(venue.licensed.courses[0].name).toBe("Old");
    expect(venue.osm[0].id).toBe("way/1");
    expect((await view("/cards/golfapi:11")).body.course.card.par.men).toEqual([4]);
    expect((await view("/map")).body).toMatchObject({ licensed: { clubs: 1, cards: 1 }, osm: { courses: 1, holes: 9 } });
  });

  it("shows the open scorecards only once their own source is approved, whatever the map's state", async () => {
    expect((await view("/venues/w-1")).body.open).toEqual([]);
    const id = await approve("yardage-hub", "osm");
    expect((await view("/venues/w-1")).body.open).toMatchObject([{ name: "East", club: "Imaginary Links", holes: 9, card: { tees: [{ yards: 2700 }] } }]);
    const all = await h.db.all<{ id: string }>("SELECT id FROM sources WHERE kind = 'osm' AND id <> ?", [id]);
    await h.db.run("UPDATE sources SET review_status = 'rejected' WHERE id = ?", [all[0]!.id]);
    expect((await view("/venues/w-1")).body).toMatchObject({ osm: [], open: [{ id: "c1" }] });
    await h.db.run("UPDATE sources SET review_status = 'approved' WHERE id = ?", [all[0]!.id]);
  });

  it("never serves either layer from the Data API", async () => {
    const read = (path: string) => h.json(path, { token: h.tokens.read_api });
    expect((await read("/v1/venues/w-1")).status).toBe(404);
    expect(JSON.stringify((await read("/v1/venues")).body)).not.toContain("Imaginary");
    expect(JSON.stringify((await read("/v1/export")).body ?? "")).not.toContain("Imaginary");
    expect((await h.json("/admin/api/cards/golfapi:11")).status).toBe(401);
  });
});

describe("the bulk loaders", () => {
  it("reads a provider card, drops impossible values and reports what looks wrong", () => {
    const tee = Object.fromEntries(Array.from({ length: 18 }, (_, i) => [`length${i + 1}`, i < 9 ? 400 : ""]));
    const card = toCard({ numHoles: "9", measure: "y", parsMen: [4, 4, 4, 4, 4, 3, 3, 3, 0], indexesMen: [1, 2, 3, 4, 5, 6, 7, 8, 8], parsWomen: [], indexesWomen: [], tees: [{ teeName: " Test ", teeColor: "red", ...tee, courseRatingMen: "", slopeMen: "900" }] });
    expect(card.tees[0]).toMatchObject({ name: "Test", colour: null, rating: { men: null }, slope: { men: null } });
    expect(card.par.men[8]).toBeNull();
    expect(cardProblems(card, 9)).toEqual(["1 hole has no par", "Stroke index repeats a number", "Length and par look out of step on holes 6, 7, 8"]);
  });

  it("gives a club the same Wedge ID every time", () => {
    expect(wedgeId("1")).toBe(wedgeId("1"));
    expect(wedgeId("1")).not.toBe(wedgeId("2"));
    expect(wedgeId("1")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("knows countries by the names providers use", () => {
    expect([countryCode("England", "UK"), countryCode("", "USA"), countryCode("South Korea"), countryCode("Atlantis")]).toEqual(["GB", "US", "KR", null]);
  });

  it("ties a mapped course to the venue on its land, not to a neighbour", () => {
    const ring = decodeLine(SQUARE);
    expect(ring[0]).toEqual([1, 1]);
    expect(inside([1.5, 1.5], ring)).toBe(true);
    const near = grid([{ id: "a", name: "Imaginary Links Golf Club", lat: 1.5, lon: 1.5 }, { id: "b", name: "Pretend Park Golf Club", lat: 1.501, lon: 1.501 }]);
    expect(linkCourse({ name: "Imaginary Links", lat: 1.5, lon: 1.5, shapes: { edge: [SQUARE] } }, near)?.id).toBe("a");
    expect(linkCourse({ name: "Somewhere Else", lat: 1.5, lon: 1.5, shapes: { edge: [SQUARE] } }, near)).toBeNull();
    expect(linkCourse({ name: null, lat: 1.5, lon: 1.5, shapes: { edge: [SQUARE] } }, near)).toBeNull();
  });
});

describe("open scorecards", () => {
  const rows = (n: number, f: (i: number) => object) => Array.from({ length: n }, (_, i) => f(i + 1));
  const holes = rows(9, (i) => ({ number: String(i), par: "4", handicap: String(i), women_par: i === 1 ? "5" : "", women_handicap: "" }));
  const tee = (key: string, yards: number, total: string) => ({ tee: { tee_key: key, name: key, total_yardage: total }, lengths: rows(9, (i) => ({ tee_key: key, hole_number: String(i), yards: String(yards), par: "" })) });

  it("keeps the tees that add up, and only indexes that make sense", () => {
    const [good, wrong, short] = [tee("Blue", 300, "2705"), tee("White", 280, "2900"), tee("Red", 200, "")];
    const card = toOpenCard(holes, [good.tee, wrong.tee, short.tee], [...good.lengths, ...wrong.lengths, ...short.lengths.slice(1)], [{ tee_key: "Blue", gender: "M", rating: "35.1", slope: "120" }, { tee_key: "Blue", gender: "", rating: "", slope: "300" }]);
    expect(card.tees).toEqual([{ name: "Blue", yards: 2700, lengths: Array(9).fill(300), ratings: [{ who: "men", rating: 35.1, slope: 120 }] }]);
    expect(card.si).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]); expect(card.par_w[0]).toBe(5);
    expect(toOpenCard(holes.map((h: object) => ({ ...h, handicap: "1" })), [good.tee], good.lengths, []).si).toBeNull();
    expect(toOpenCard(holes.slice(1), [good.tee], good.lengths, [])).toBeNull();
    expect(toOpenCard(holes, [wrong.tee], wrong.lengths, [])).toBeNull();
  });

  it("counts the maps and the cards within D1's limits", async () => {
    const h = await harness();
    try {
      const osm = new D1Adapter(h.env.OSM_DB);
      await osm.run("INSERT INTO osm_courses (id, latitude, longitude, grade, holes, holes_par, holes_si, greens, tees, holes_json, shapes_json, data_date) VALUES ('way/1', 0.5, 0.5, 'A', 9, 9, 0, 9, 9, '[]', '{}', '2026-12-14')");
      await osm.run("INSERT INTO open_cards VALUES ('c1', NULL, NULL, 'Imaginary', NULL, 0.5, 0.5, 9, 36, '{}', '2026-12-21')");
      for (const sql of TOTALS_SQL.split(";\n").filter(Boolean)) await osm.run(sql);
      expect(Object.fromEntries((await osm.all<{ k: string; n: number }>("SELECT k, n FROM osm_totals")).map((r) => [r.k, r.n]))).toEqual({ courses: 1, linked: 0, full: 1, holes: 9, greens: 9, cards: 1 });
    } finally { await h.stop(); }
  });

  it("reads commas and quotes inside a name", () => {
    expect(readCsv('id,name\r\n1,"Fictional ""Old"", North"\r\n2,Plain\n')).toEqual([{ id: "1", name: 'Fictional "Old", North' }, { id: "2", name: "Plain" }]);
  });
});
