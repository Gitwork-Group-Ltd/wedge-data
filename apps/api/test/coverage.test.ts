import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { noteCoverage } from "../src/services/coverage.js";
import { D1Adapter } from "../src/lib/db.js";
import { ADMIN, fixtureSource, harness, post, put, VIEWER, type Harness } from "./helpers.js";

// Every venue here is made up, in the sea off West Africa.
const NOW = "2026-12-23T00:00:00Z";

describe("our data taking over from the provider's", () => {
  let h: Harness;
  let lic: D1Adapter, osm: D1Adapter;
  const as = ADMIN;
  const source = async (name: string, kind = "fixture") => {
    const s = (await h.json("/admin/api/sources", { ...post({ ...fixtureSource, name, kind }), as })).body;
    await h.json(`/admin/api/sources/${s.id}/review`, { ...post({ status: "approved" }), as });
    return s.id as string;
  };
  const load = async (src: string, hash: string, rows: object[]) => {
    const b = (await h.json("/admin/api/imports", { ...post({ source_id: src, title: hash, fetched_at: NOW, file_hash: hash, parts: 1 }), as })).body;
    await h.json(`/admin/api/imports/${b.id}/parts/1`, { ...put({ rows }), as });
    return (await h.json(`/admin/api/imports/${b.id}/publish`, { ...post({}), as })).body;
  };
  const row = (value: string, name: string, latitude: number, more: object = {}) => ({ id: { system: "madeup", value }, values: { name, country_code: "GB", latitude, longitude: 0.5, ...more } });
  const club = (id: string) => lic.first<{ wedge_id: string; linked: number; maybe_id: string | null }>("SELECT wedge_id, linked, maybe_id FROM lic_clubs WHERE id = ?", [id]);
  const seen = async () => { await h.db.run("DELETE FROM kept_answers WHERE k LIKE 'coverage3:%'", []); return (await h.json("/admin/api/coverage", { as: VIEWER })).body; };
  let ours: string;

  beforeAll(async () => {
    h = await harness();
    lic = new D1Adapter(h.env.LICENSED_DB!); osm = new D1Adapter(h.env.OSM_DB);
    for (const [id, name, lat] of [["p:1", "Imaginary Links Golf Club", 1.001], ["p:2", "Quite Different Name", 2.001], ["p:3", "Far Away Park", 40]] as const)
      await lic.run("INSERT INTO lic_clubs (id, wedge_id, linked, name, norm, country_code, latitude, longitude, detail_json, updated_at) VALUES (?, ?, 0, ?, ?, 'GB', ?, 0.5, '{}', ?)", [id, `w-${id}`, name, name.toLowerCase(), lat, NOW]);
    for (const [k, n] of Object.entries({ clubs: 3, linked: 0, courses: 0, cards: 7, "country:GB": 3 })) await lic.run("INSERT INTO lic_totals VALUES (?, ?)", [k, n]);
    await osm.run("INSERT INTO osm_courses (id, wedge_id, name, latitude, longitude, grade, holes, holes_par, holes_si, greens, tees, holes_json, shapes_json, data_date) VALUES ('way/1', 'w-p:1', 'Imaginary', 1, 0.5, 'A', 9, 9, 0, 9, 9, '[]', '{}', '2026-12-14')", []);
    await osm.run("INSERT INTO osm_totals VALUES ('courses', 1)", []);
    await lic.run("INSERT INTO lic_courses (id, club_id, has_card, greens, card_json, updated_at) VALUES ('p:11', 'p:1', 1, 9, '{}', ?), ('p:12', 'p:1', 1, 0, '{}', ?), ('p:21', 'p:2', 0, 9, '{}', ?)", [NOW, NOW, NOW]);
    ours = await source("Made-up list");
  });
  afterAll(() => h.stop());

  it("touches nothing of the provider's while its source isn't approved", async () => {
    await load(ours, "a", [row("0", "Far Away Park", 40)]);
    expect(await club("p:3")).toMatchObject({ linked: 0, wedge_id: "w-p:3" });
    expect(await seen()).toMatchObject({ days: [], countries: [{ code: "GB", venues: 1, clubs: 0 }] });
  });

  it("moves a clear match and its map under our venue, and only notes a doubtful one", async () => {
    await source("Fictional provider", "provider_reference");
    await source("Fictional map", "osm");
    await load(ours, "b", [row("1", "Imaginary Links", 1, { holes_total: 18, designer: "Nobody Real" }), row("2", "Pretend Dunes", 2)]);
    const [a, b] = [await club("p:1"), await club("p:2")];
    expect(a!.linked).toBe(1);
    expect(b).toMatchObject({ linked: 0, wedge_id: "w-p:2" });
    expect(b!.maybe_id).not.toBeNull();
    const venue = (await h.json(`/admin/api/venues/${a!.wedge_id}`, { as: VIEWER })).body;
    expect(venue.current.snapshot.fields.name.value).toBe("Imaginary Links");
    expect(venue.osm[0].id).toBe("way/1");
    expect(Object.fromEntries((await lic.all<{ k: string; n: number }>("SELECT k, n FROM lic_totals")).map((t) => [t.k, t.n]))).toMatchObject({ clubs: 3, linked: 1, "country:GB": 2 });
  });

  it("writes today's line just after midnight, even with a fresh answer from yesterday, then lets the other jobs run", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime("2027-03-01T23:59:00Z"); expect(await noteCoverage(h.env)).toBe(true); expect(await noteCoverage(h.env)).toBe(false);
      vi.setSystemTime("2027-03-02T00:03:00Z"); expect(await noteCoverage(h.env)).toBe(true); expect(await noteCoverage(h.env)).toBe(false);
      expect(await h.db.first("SELECT 1 AS x FROM kept_answers WHERE k = 'coverage-day:2027-03-02'", [])).toEqual({ x: 1 });
    } finally { vi.useRealTimers(); await h.db.run("DELETE FROM kept_answers WHERE k LIKE 'cover%' OR k LIKE 'standing%'", []); }
  });

  it("counts by country, and forgets the provider the moment it's blocked", async () => {
    expect(await seen()).toMatchObject({ maps: 1, countries: [{ code: "GB", venues: 3, holes: 1, history: 1, own_cards: 0, clubs: 3, matched: 1, cards: 2, green_clubs: 2, mapped: 1 }] });
    // One line a day is kept, so progress can be shown over time.
    expect((await seen()).days).toEqual([expect.objectContaining({ clubs: 3, matched: 1, cards: 2, own_cards: 0, green_clubs: 2, mapped: 1 })]);
    const p = (await h.json("/admin/api/sources", { as })).body.sources.find((s: { kind: string }) => s.kind === "provider_reference");
    await h.json(`/admin/api/sources/${p.id}/review`, { ...post({ status: "rejected" }), as });
    expect((await h.json("/admin/api/coverage", { as: VIEWER })).body).toMatchObject({ days: [], countries: [{ code: "GB", clubs: 0, matched: 0, cards: 0 }] });
    expect((await h.json("/admin/api/coverage")).status).toBe(401);
  });
});
