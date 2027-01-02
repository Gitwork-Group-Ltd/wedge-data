/** One club, listed twice. Every name, place and number here is made up. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { D1Adapter } from "../src/lib/db.js";
import { mergeTwins, twinsIn, type Listing } from "../src/services/twins.js";
import { ADMIN, harness, post, seedVenue, type Harness } from "./helpers.js";

const at = (id: string, name: string, over: Partial<Listing> = {}): Listing => ({ id, name, phone: "+440000000001", country_code: "GB", latitude: 51, longitude: -1, courses: 0, was: 0, website: null, ...over });
const found = (...all: Listing[]) => twinsIn(all).map((p) => `${p.drop.id}>${p.keep.id}`);

describe("telling a second listing from another club", () => {
  it("needs the same name and the same phone, and keeps the fuller one", () => {
    expect(found(at("a", "Imaginary Heath Golf Club"), at("b", "Imaginary Heath Golf Course", { latitude: 51.3, website: "https://x.example.test" }))).toEqual(["a>b"]);
    expect(found(at("a", "Imaginary Heath Golf Club"), at("b", "Imaginary Heath Golf Club", { phone: "+440000000002" }))).toEqual([]);
    expect(found(at("a", "Imaginary Heath Golf Club"), at("b", "Fictional Dunes Golf Club"))).toEqual([]);
    expect(found(at("a", "Imaginary Heath Golf Club"), at("b", "Imaginary Heath Golf Club", { latitude: 53 }))).toEqual([]);
    expect(found(at("a", "Imaginary Heath Golf Club"), at("b", "Imaginary Heath Golf Club", { country_code: "IE" }))).toEqual([]);
  });
  it("allows for a spare word, a place or a letter when they're close together", () => {
    const pair = (a: string, b: string, over: Partial<Listing> = {}) => found(at("a", a, { website: "https://x.example.test" }), at("b", b, { latitude: 51.02, ...over }));
    expect(pair("Imaginary Heath Golf Club", "Imaginary Heath Town & Country Club")).toEqual(["b>a"]);
    expect(pair("Imaginary Heath Golf Club", "Imaginary Heath Golf Club Ltd")).toEqual(["b>a"]);
    expect(pair("ImaginaryHeath Golf Club", "Imaginery Heath Golf Course")).toEqual(["b>a"]);
    expect(pair("Imaginary Golf Club", "Imaginary Golf Club at Nowhere", { locality: "Nowhere" })).toEqual(["b>a"]);
    // Too far for a place, or for anything that isn't word for word.
    expect(pair("Imaginary Golf Club", "Imaginary Golf Club at Nowhere", { locality: "Nowhere", latitude: 51.04 })).toEqual([]);
    expect(pair("Imaginary Heath Golf Club", "Imaginary Heath Town & Country Club", { latitude: 51.1 })).toEqual([]);
    // Another course or another club, run from one office.
    expect(pair("Imaginary Heath Golf Club", "Imaginary Dunes Golf Club")).toEqual([]);
    expect(pair("Imaginary Heath East Golf Course", "Imaginary Heath West Golf Course")).toEqual([]);
    expect(pair("Imaginary Heath Golf Course", "Imaginary Heath Executive Golf Course")).toEqual([]);
    expect(pair("Imaginary Resort Golf Club", "Imaginary Resort - Nowhere Golf Course", { locality: "Nowhere" })).toEqual([]);
    expect(pair("Imaginary Town Golf Club", "Fictional Town Golf Club", { locality: "Fictional" })).toEqual([]);
  });
  it("leaves chains, one with its own scorecard, and one somebody brought back", () => {
    const n = "Imaginary Heath Golf Club";
    expect(found(...["a", "b", "c", "d"].map((i) => at(i, n)))).toEqual([]);
    expect(found(at("a", n, { courses: 1 }), at("b", n, { courses: 1 }))).toEqual([]);
    expect(found(at("a", n), at("b", n, { courses: 1 }))).toEqual(["a>b"]);
    expect(found(at("a", n, { website: "https://x.example.test" }), at("b", n, { was: 1 }))).toEqual([]);
    expect(found(at("a", "Imaginary Golf"), at("b", "Imaginary Golf"))).toEqual([]); // a shop or a bar can have two branches
  });
});

describe("merging them", () => {
  let h: Harness, keep: string, drop: string, db: D1Adapter;
  const v1 = (path: string) => h.json(`/v1${path}`, { token: h.tokens.read_api });
  beforeAll(async () => {
    h = await harness(); db = new D1Adapter(h.env.CORE_DB); keep = (await seedVenue(h)).venueId; drop = "01900000-0000-7000-8000-00000000d00d";
    const pub = (await h.db.first<Record<string, string | number>>("SELECT * FROM publications WHERE root_id = ?", [keep]))!;
    await h.db.run("UPDATE venues SET phone = '+440000000001', latitude = 51, longitude = -1, country_code = 'GB', locality = 'Nowhere' WHERE id = ?", [keep]);
    await h.db.run("INSERT INTO venues (id, status, name, normalised_name, phone, latitude, longitude, country_code, is_fixture, created_at, updated_at) SELECT ?, 'published', name, normalised_name, phone, 51.2, -1, 'GB', is_fixture, created_at, updated_at FROM venues WHERE id = ?", [drop, keep]);
    await h.db.run("INSERT INTO publications (id, root_type, root_id, version, snapshot_json, snapshot_hash, published_by, published_at, note, is_fixture) VALUES ('p-drop', 'venue', ?, 1, ?, ?, 'x', ?, 'x', ?)", [drop, String(pub.snapshot_json).replaceAll(keep, drop), pub.snapshot_hash!, pub.published_at!, pub.is_fixture!]);
    await h.db.run("INSERT INTO published_heads (root_type, root_id, publication_id, updated_at) VALUES ('venue', ?, 'p-drop', '2026-01-01')", [drop]);
    await h.db.run("INSERT INTO external_ids (id, entity_type, entity_id, system, value, method, score, reasons, linked_by, linked_at) VALUES ('e-drop', 'venue', ?, 'overture', 'made-up', 'auto', 1, 'x', 'x', '2026-01-01')", [drop]);
  });
  afterAll(() => h.stop());

  it("puts the second one out of sight, and its id leads to the first", async () => {
    expect((await v1(`/venues/${drop}`)).status).toBe(200);
    expect(await mergeTwins(h.env, db, "autopilot")).toBe(1);
    expect(await mergeTwins(h.env, db, "autopilot")).toBe(0); // once a day
    const r = await h.fetch(`/v1/venues/${drop}/about?x=1`, { token: h.tokens.read_api, redirect: "manual" });
    expect([r.status, r.headers.get("location")]).toEqual([308, `/v1/venues/${keep}/about?x=1`]);
    expect((await h.fetch(`/v1/venues/${drop}`, { token: h.tokens.read_api, redirect: "manual" })).headers.get("location")).toBe(`/v1/venues/${keep}`);
    expect((await v1("/venues/01900000-0000-7000-8000-000000000bad")).status).toBe(404);
    expect((await v1("/ids/overture/made-up")).body.venue_id).toBe(keep);
    expect((await v1("/merged")).body.data).toMatchObject([{ id: drop, merged_into: keep }]);
    expect((await v1("/venues")).body.data.map((v: { id: string }) => v.id)).toEqual([keep]);
    const page = (await h.json(`/admin/api/venues/${drop}`, { as: ADMIN })).body;
    expect(page).toMatchObject({ current: null, merged: { id: keep } }); expect(page.history).toHaveLength(1);
  });

  it("comes back when somebody says it's wrong, and stays back", async () => {
    expect((await h.json(`/admin/api/venues/${drop}/rollback`, { ...post({ publication_id: "p-drop", note: "Two clubs after all" }), as: ADMIN })).status).toBe(201);
    expect((await v1(`/venues/${drop}`)).status).toBe(200);
    await h.db.run("UPDATE venues SET phone = '+440000000001', country_code = 'GB', latitude = 51.2, longitude = -1 WHERE id = ?", [drop]);
    await h.db.run("DELETE FROM kept_answers WHERE k = 'twins'");
    expect(await mergeTwins(h.env, db, "autopilot")).toBe(0);
    expect((await v1("/merged")).body.data).toEqual([]);
  });
});
