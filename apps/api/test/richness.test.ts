/** Completeness, the W, photos and autopilot. Every place here is made up. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { D1Adapter } from "../src/lib/db.js";
import { autopilotTurn, publishIfSafe } from "../src/services/autopilot.js";
import { aerial, choosePhotos, findPhotos } from "../src/services/photos.js";
import { PARTS, richnessOf, standing } from "../src/services/richness.js";
import { ADMIN, fixtureSource, harness, post, REVIEWER, VIEWER, type Harness } from "./helpers.js";

describe("how complete each venue is", () => {
  let h: Harness, db: D1Adapter;
  const approve = async (name: string, kind: string) => {
    const { body } = await h.json("/admin/api/sources", { ...post({ ...fixtureSource, name, kind }), as: ADMIN });
    await h.json(`/admin/api/sources/${body.id}/review`, { ...post({ status: "approved" }), as: ADMIN });
    return body.id as string;
  };
  const venue = async (id: string, over: Record<string, unknown> = {}) => {
    const v = { name: `Fictional ${id}`, country_code: "US", latitude: 40, longitude: -100, address: null, website: null, phone: null, ...over };
    await h.db.run("INSERT INTO venues (id, status, name, normalised_name, country_code, latitude, longitude, address, website, phone, is_fixture, created_at, updated_at) VALUES (?, 'published', ?, lower(?), ?, ?, ?, ?, ?, ?, 1, '2026-01-01', '2026-01-01')", [id, v.name, v.name, v.country_code, v.latitude, v.longitude, v.address, v.website, v.phone] as string[]);
    await h.db.run("INSERT INTO publications (id, root_type, root_id, version, snapshot_json, snapshot_hash, published_by, published_at, is_fixture) VALUES (?1, 'venue', ?2, 1, ?3, ?1, 'x', '2026-01-01', 1)", [`p${id}`, id, JSON.stringify({ kind: "venue", id, fields: {} })]);
    await h.db.run("INSERT INTO published_heads (root_type, root_id, publication_id, updated_at) VALUES ('venue', ?, ?, '2026-01-01')", [id, `p${id}`]);
  };
  const club = async (wedge: string, linked: number, detail: object, card: number, greens: number) => {
    await h.env.LICENSED_DB!.batch([
      h.env.LICENSED_DB!.prepare("INSERT INTO lic_clubs (id, wedge_id, linked, name, norm, country_code, latitude, longitude, detail_json, updated_at) VALUES (?, ?, ?, 'Provider name', 'provider name', 'US', 40, -100, ?, '2026-01-01')").bind(`c-${wedge}`, wedge, linked, JSON.stringify(detail)),
      h.env.LICENSED_DB!.prepare("INSERT INTO lic_courses (id, club_id, holes_count, has_card, greens, card_json, updated_at) VALUES (?, ?, 18, ?, ?, '{}', '2026-01-01')").bind(`k-${wedge}`, `c-${wedge}`, card, greens),
    ]);
  };
  beforeAll(async () => {
    h = await harness(); db = new D1Adapter(h.env.CORE_DB);
    await venue("a", { address: "1 Made Up Road", website: "https://a.example.test/", phone: "1" });
    await venue("b", { address: "2 Made Up Road" });
    await approve("Provider", "provider_reference");
    await approve("Maps", "osm").catch(() => null);
    await club("a", 1, { address: "x", website: "y", phone: null }, 0, 0);
    await club("b", 1, { address: "x", website: "y", phone: "z" }, 1, 18);
    await club("only", 0, { address: "x" }, 1, 0);
  });
  afterAll(async () => { vi.unstubAllGlobals(); await h.stop(); });

  it("weighs every part, and they add up to 100", () => expect(PARTS.reduce((n, p) => n + p.weight, 0)).toBe(100));

  it("counts only what's ours, and gives the W when the provider adds nothing", async () => {
    const r = await richnessOf(h.env, ["a", "b", "only"]);
    // The provider knows how many holes "a" has and we don't, so it isn't ours alone yet.
    expect(r.get("a")).toMatchObject({ score: 35, band: "red", own: false, with_provider: 45 });
    expect(r.get("b")).toMatchObject({ score: 20, band: "red", own: false, with_provider: 75 });
    expect(r.get("only")).toMatchObject({ score: 0, own: false });
    await h.db.run("UPDATE venues SET holes_total = 18 WHERE id = 'a'", []);
    expect((await richnessOf(h.env, ["a"])).get("a")).toMatchObject({ score: 45, band: "amber", own: true, with_provider: 45 });
  });

  it("counts holes from a full map, but not from half of one", async () => {
    const map = (id: string, w: string, holes: number) => h.env.OSM_DB!.prepare("INSERT INTO osm_courses (id, wedge_id, latitude, longitude, grade, holes, holes_par, holes_si, greens, tees, holes_json, shapes_json, data_date) VALUES (?, ?, 40, -100, 'C', ?, 0, 0, 0, 0, '[]', '{}', '2026-01-01')").bind(id, w, holes).run();
    const holes = async () => (await richnessOf(h.env, ["b"])).get("b")!.parts.find((p) => p.key === "holes")!.from;
    await map("h1", "b", 13); expect(await holes()).toBe("provider");
    await map("h2", "b", 18); expect(await holes()).toBe("wedge");
    await h.env.OSM_DB!.prepare("DELETE FROM osm_courses WHERE id IN ('h1','h2')").run();
  });

  it("counts an open scorecard, because it's free", async () => {
    const card = async () => (await richnessOf(h.env, ["b"])).get("b")!.parts.find((p) => p.key === "card")!.from;
    const before = await card();
    await h.env.OSM_DB!.prepare("INSERT INTO open_cards VALUES ('k1', 'b', NULL, 'Fictional', NULL, 40, -100, 18, 72, '{}', '2026-12-21')").run(); expect(await card()).toBe(before);
    await h.db.run("INSERT INTO sources (id, name, kind, licence, terms_url, date_checked, attribution, can_store, can_redistribute, can_use_with_ai, share_alike, review_status, created_by, created_at, updated_at) VALUES ('yh', 'yardage-hub', 'osm', 'x', 'https://example.test/', '2026-11-01', 'x', 1, 0, 1, 1, 'approved', 'test', '2026-01-01', '2026-01-01')", []);
    expect(await card()).toBe("wedge");
    await h.db.run("DELETE FROM sources WHERE id = 'yh'", []); await h.env.OSM_DB!.prepare("DELETE FROM open_cards").run();
  });

  it("adds up both sides the same way", async () => {
    const s = await standing(h.env);
    expect(s.ours).toMatchObject({ venues: 2, own: 1, amber: 1, red: 1, green: 0, average: 33, parts: { address: 2, website: 1, holes: 1, card: 0 } });
    expect(s.paid).toMatchObject({ venues: 3, parts: { address: 3, website: 2, phone: 1, holes: 3, card: 2, map: 1, hours: 0 } });
    expect((await h.json("/admin/api/coverage", { as: VIEWER })).body).toMatchObject({ standing: s, progress: [{ ours: 2, paid: 3, own: 1 }] });
  });

  it("shows it in the list, and finds venues by colour", async () => {
    const list = async (q: string) => (await h.json(`/admin/api/places?${q}`, { as: VIEWER })).body;
    expect((await list("")).places).toEqual(expect.arrayContaining([expect.objectContaining({ id: "a", score: 45, band: "amber", own: true }), expect.objectContaining({ id: "only", score: 0, own: false, licensed: true })]));
    expect(await list("band=amber")).toMatchObject({ total: 1, places: [{ id: "a" }] });
    expect(await list("band=green")).toMatchObject({ total: 0, places: [] });
    expect((await list("sort=full")).places.map((p: any) => p.id)).toEqual(["a", "b"]);
    expect((await list("sort=empty")).places.map((p: any) => p.id)).toEqual(["b", "a"]);
    expect(await list("sort=full&q=fictional b")).toMatchObject({ total: 1, places: [{ id: "b" }] });
    await h.db.run("INSERT INTO venue_sorts (venue_id, kind, sorted_at) VALUES ('b', 'range', '2026-01-01')", []);
    expect(await list("kind=range")).toMatchObject({ total: 1, places: [{ id: "b" }] });
    expect(await list("kind=range&band=amber")).toMatchObject({ total: 0 });
    expect(await list("kind=short_course")).toMatchObject({ total: 0 });
    await h.db.run("UPDATE venues SET normalised_name = 'fictional a par 3' WHERE id = 'a'", []);
    expect(await list("kind=short_course")).toMatchObject({ total: 1, places: [{ id: "a" }] });
    await h.db.run("DELETE FROM venue_sorts", []);
  });

  it("sorts by the longest course, whoever holds the venue, and only counts whole cards", async () => {
    const list = async (q: string) => (await h.json(`/admin/api/places?${q}`, { as: VIEWER })).body;
    const card = (id: string, unit: string, lengths: (number | null)[][], holes = 18) => h.env.LICENSED_DB!.prepare("INSERT INTO lic_courses (id, club_id, holes_count, par_total, has_card, card_json, updated_at) VALUES (?, ?, ?, 72, 1, ?, '2026-01-01')").bind(`y-${id}-${unit}`, `c-${id}`, holes, JSON.stringify({ unit, tees: lengths.map((l) => ({ lengths: l })) })).run();
    await card("b", "yards", [Array(18).fill(300), Array(18).fill(350)]);
    await card("only", "metres", [Array(18).fill(400), [...Array(17).fill(900), null]]);
    await card("a", "yards", [Array(18).fill(200)], 9);
    const long = await list("sort=long");
    expect(long.places.map((p: any) => [p.id, p.yards, p.licensed])).toEqual([["only", 7874, true], ["b", 6300, false]]);
    expect((await list("sort=short")).places.map((p: any) => p.id)).toEqual(["b", "only"]);
    expect((await list("sort=long&band=red")).places.map((p: any) => p.id)).toEqual(["b"]);
    const who = async (w: string, more = "") => { const r = await list(`who=${w}${more}`); return [r.total, r.places.map((p: any) => p.id)]; };
    expect(await who("wedge")).toEqual([2, ["a", "b"]]);
    expect(await who("paid")).toEqual([3, expect.arrayContaining(["a", "b", "only"])]);
    expect(await who("only-paid")).toEqual([1, ["only"]]);
    expect(await who("only-paid", "&sort=long")).toEqual([1, ["only"]]);
    expect(await who("only-wedge")).toEqual([0, []]);
    await h.env.LICENSED_DB!.prepare("UPDATE lic_clubs SET linked = 0 WHERE id = 'c-a'").run();
    expect(await who("only-wedge")).toEqual([1, ["a"]]);
    await h.env.LICENSED_DB!.prepare("UPDATE lic_clubs SET linked = 1 WHERE id = 'c-a'").run();
    await h.env.LICENSED_DB!.batch(["('clubs', 3)", "('linked', 2)", "('courses', 6)", "('cards', 5)"].map((v) => h.env.LICENSED_DB!.prepare(`INSERT INTO lic_totals VALUES ${v}`)));
    expect((await h.json("/admin/api/places/counts", { as: VIEWER })).body).toMatchObject({ all: 3, wedge: 2, paid: 3, both: 2, only_wedge: 0, only_paid: 1, paid_cards: 5, wedge_cards: 0, courses: { all: 6, wedge: 0, paid: 6, only_wedge: 0, only_paid: 2 } });
    await h.env.OSM_DB!.batch([["o1", "a"], ["o2", "a"], ["o3", "z"]].map(([id, w]) => h.env.OSM_DB!.prepare("INSERT INTO osm_courses (id, wedge_id, latitude, longitude, grade, holes, holes_par, holes_si, greens, tees, holes_json, shapes_json, data_date) VALUES (?, ?, 40, -100, 'C', 0, 0, 0, 0, 0, '[]', '{}', '2026-01-01')").bind(id, w)));
    expect((await h.json("/admin/api/places/counts", { as: VIEWER })).body.courses).toEqual({ all: 7, wedge: 3, paid: 6, only_wedge: 1, only_paid: 2 });
    await h.env.OSM_DB!.prepare("DELETE FROM osm_courses WHERE id IN ('o1','o2','o3')").run();
    await h.env.LICENSED_DB!.prepare("DELETE FROM lic_totals").run();
    // Nine holes played twice isn't 3,600 yards of golf.
    expect((await list("q=fictional a")).places[0]).toMatchObject({ yards: 1800 });
    await h.env.LICENSED_DB!.prepare("DELETE FROM lic_courses WHERE id LIKE 'y-%'").run();
  });

  it("tells the Data API nothing about the provider", async () => {
    const res = await h.json("/v1/venues/b", { token: h.tokens.read_api });
    expect(res.body.completeness).toMatchObject({ percent: 20, missing: expect.arrayContaining(["website", "card"]) });
    expect(JSON.stringify(res.body)).not.toMatch(/provider/i);
  });

  it("shows a view from above only where the photos cover, and once the source is approved", async () => {
    expect(aerial({ country_code: "GB", latitude: 51, longitude: 0 }, ["US"])).toBeNull();
    expect(aerial({ country_code: "US", latitude: 21, longitude: -157 }, ["US"])).toBeNull();
    expect((await h.json("/v1/venues/a", { token: h.tokens.read_api })).body.images).toEqual([]);
    await approve("USGS aerial photos", "open_data");
    expect((await h.json("/v1/venues/a", { token: h.tokens.read_api })).body).toMatchObject({ completeness: { percent: 55 }, images: [{ kind: "aerial", credit: "USGS, USDA, The National Map", licence: "Public domain" }] });
  });

  const file = (title: string, licence: string, over: object = {}) => ({ title: `File:${title}.jpg`, categories: [], imageinfo: [{ mime: "image/jpeg", width: 2000, height: 1200, thumburl: `https://upload.wikimedia.org/${encodeURIComponent(title)}.jpg`, descriptionurl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(title)}`, extmetadata: { LicenseShortName: { value: licence }, Artist: { value: "<a href='x'>A. Person</a>" }, LicenseUrl: { value: "javascript:alert(1)" } }, ...over }] });
  it("takes only golf photos that anyone may use", () => {
    const got = choosePhotos([file("Fictional church", "CC BY-SA 4.0"), file("Golf course at Madeup", "CC BY-SA 2.0"), file("Golf course for charity", "CC BY-NC 2.0"), file("Golf course map", "CC0"), file("Golf club tiny", "CC0", { width: 200 })], "Madeup Golf Club");
    expect(got).toMatchObject([{ title: "Golf course at Madeup", author: "A. Person", licence: "CC BY-SA 2.0", licence_url: null }]);
  });

  it("looks once at each venue, and backs off when asked to slow down", async () => {
    let calls = 0, status = 429;
    vi.stubGlobal("fetch", async () => { calls++; return status === 200 ? Response.json({ query: { pages: [file("The golf links", "CC BY 4.0")] } }) : new Response("slow down", { status }); });
    expect(await findPhotos(db)).toBe(0); expect(calls).toBe(0);
    await approve(COMMONS, "open_data");
    expect(await findPhotos(db)).toBe(0); expect(calls).toBe(1);
    expect(await findPhotos(db)).toBe(0); expect(calls).toBe(1);
    status = 200; await h.db.run("DELETE FROM kept_answers WHERE k = 'photos:venues'", []);
    expect(await findPhotos(db)).toBe(2); expect(await findPhotos(db)).toBe(0); expect(calls).toBe(3);
    const p = (await h.json("/admin/api/venues/a", { as: VIEWER })).body.pictures[0];
    expect(p).toMatchObject({ kind: "photo", title: "The golf links" });
    expect((await h.json(`/admin/api/photos/${p.id}/hide`, { ...post({}), as: VIEWER })).status).toBe(403);
    await h.json(`/admin/api/photos/${p.id}/hide`, { ...post({}), as: REVIEWER });
    expect((await h.json("/admin/api/venues/a", { as: VIEWER })).body.pictures.map((x: { kind: string }) => x.kind)).toEqual(["aerial"]);
  });
  const COMMONS = "Wikimedia Commons";

  it("publishes by itself only when an admin says so, and only what's safe", async () => {
    const src = await approve("Fictional list", "fixture");
    const start = (await h.json("/admin/api/imports", { ...post({ source_id: src, title: "List", fetched_at: "2026-01-01T00:00:00Z", file_hash: "f".repeat(64), parts: 1 }), as: REVIEWER })).body;
    const sent = await h.json(`/admin/api/imports/${start.id}/parts/1`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ rows: [{ id: { system: "fict", value: "1" }, values: { name: "Invented Valley Golf Club", country_code: "GB", latitude: 52, longitude: -1.5 } }] }), as: REVIEWER });
    if (sent.status !== 200) throw new Error(JSON.stringify([start, sent.body]));
    expect(sent.body.state).toBe("needs_review");
    const state = async () => (await h.db.first<{ state: string }>("SELECT state FROM import_batches WHERE id = ?", [start.id]))!.state;
    // On from the start, and it stays off once an admin says so.
    expect((await h.json("/admin/api/autopilot", { as: VIEWER })).body).toEqual({ on: true, by: null, at: null, a_day: 2000 });
    expect((await h.json("/admin/api/autopilot", { ...post({ on: false }), as: ADMIN })).body).toMatchObject({ on: false, by: ADMIN });
    await autopilotTurn(h.env, db); expect(await state()).toBe("needs_review");
    expect((await h.json("/admin/api/autopilot", { ...post({ on: true }), as: REVIEWER })).status).toBe(403);
    expect((await h.json("/admin/api/autopilot", { ...post({ on: true }), as: ADMIN })).body).toMatchObject({ on: true, by: ADMIN });
    await h.db.run("INSERT INTO venue_sorts (venue_id, kind, sorted_at) VALUES ('a','course','2026'), ('b','unsure','2026')", []);
    await h.db.run("UPDATE sources SET review_status = 'unreviewed' WHERE id = ?", [src]);
    await autopilotTurn(h.env, db); expect(await state()).toBe("needs_review");
    await h.db.run("UPDATE sources SET review_status = 'approved' WHERE id = ?", [src]);
    await autopilotTurn({ ...h.env, VENUES_A_DAY: "0" }, db); expect(await state()).toBe("needs_review"); // today's venues are used up
    await autopilotTurn({ ...h.env, VENUES_A_DAY: "20000" }, db); expect(await state()).toBe("done");
    expect(await h.db.all("SELECT venue_id FROM venue_sorts WHERE accepted_by = 'autopilot'", [])).toEqual([{ venue_id: "a" }]);
    await h.db.run("UPDATE venue_sorts SET kind = 'course', part_of = 'a' WHERE venue_id = 'b'", []);
    await autopilotTurn(h.env, db);
    expect(await h.db.all("SELECT venue_id FROM venue_sorts WHERE accepted_by = 'autopilot'", [])).toEqual([{ venue_id: "a" }]);
  });
  it("fills a gap by itself, but leaves a different answer for a person", async () => {
    const src = (await h.db.first<{ id: string }>("SELECT id FROM sources WHERE name = 'Fictional list'", []))!.id;
    const id = (await h.db.first<{ id: string }>("SELECT id FROM venues WHERE name = 'Invented Valley Golf Club'", []))!.id;
    await h.db.run("INSERT INTO source_records (id, source_id, fetched_at, idempotency_key, created_by, created_at, is_fixture) VALUES ('rec', ?, '2026-01-01', 'rec', 'x', '2026-01-01', 1)", [src]);
    const send = async (key: string, field: string, value: unknown) => (await h.json("/pipeline/proposals", { ...post({ idempotency_key: key, title: key, root_type: "venue", root_id: id, claims: [{ target: { type: "venue" }, field, value, source_record_id: "rec", observed_at: "2026-01-01T00:00:00Z" }] }), token: h.tokens.pipeline })).body;
    expect(await publishIfSafe(h.env, db, (await send("fill", "opening_hours", "Daily 8am to 6pm")).id)).toBe(true);
    expect(await publishIfSafe(h.env, db, (await send("clash", "name", "Another Name Golf Club")).id)).toBe(false);
    expect((await h.json(`/v1/venues/${id}`, { token: h.tokens.read_api })).body.values).toMatchObject({ name: "Invented Valley Golf Club", opening_hours: "Daily 8am to 6pm" });
  });
});
