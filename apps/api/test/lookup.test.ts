import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { csv } from "../src/services/lookup.js";
import { ADMIN, fixtureSource, harness, post, put, type Harness } from "./helpers.js";

// Every venue here is made up. Some are at sea, some either side of the date line.
describe("finding our venues from another platform", () => {
  let h: Harness, token: string;
  const get = (path: string) => h.json(`/v1${path}`, { token });
  const match = async (places: object[]) => (await h.json("/v1/match", { ...post({ places }), token }));
  const row = (value: string, name: string, latitude: number, longitude: number, more: object = {}) => ({ id: { system: "madeup", value }, values: { name, country_code: "GB", latitude, longitude, ...more } });

  beforeAll(async () => {
    h = await harness();
    token = h.tokens.read_api;
    const s = (await h.json("/admin/api/sources", { ...post(fixtureSource), as: ADMIN })).body.id;
    await h.json(`/admin/api/sources/${s}/review`, { ...post({ status: "approved" }), as: ADMIN });
    const b = (await h.json("/admin/api/imports", { ...post({ source_id: s, title: "Made up", fetched_at: "2026-12-23T00:00:00Z", file_hash: "x", parts: 1 }), as: ADMIN })).body;
    await h.json(`/admin/api/imports/${b.id}/parts/1`, { ...put({ rows: [
      row("1", "Imaginary Links Golf Club", 1, 0.5, { website: "https://links.example.test/", designer: "=A. Nobody, Jr" }), row("2", "Pretend Moor Golf Club", 1.05, 0.5),
      row("3", "Far Invented Park", 5, 5), row("4", "West Dateline Golf Club", 10, 179.95), row("5", "East Dateline Golf Club", 10, -179.95),
    ] }), as: ADMIN });
    const done = (await h.json(`/admin/api/imports/${b.id}/publish`, { ...post({}), as: ADMIN })).body;
    expect(done.published).toBe(5);
  });
  afterAll(() => h.stop());

  it("lists what's nearby, nearest first, even across the date line", async () => {
    const near = (await get("/venues?near=1.01,0.5&within_km=20")).body.data;
    expect(near.map((v: any) => v.name)).toEqual(["Imaginary Links Golf Club", "Pretend Moor Golf Club"]);
    expect(near[0].distance_m).toBeGreaterThan(1000); expect(near[0].distance_m).toBeLessThan(1200);
    expect((await get("/venues?near=10,-179.99&within_km=20")).body.data.map((v: any) => v.name).sort()).toEqual(["East Dateline Golf Club", "West Dateline Golf Club"]);
    for (const bad of ["near=abc", "near=91,0", "near=1", "near=1,2,3", "near=1,0.5&within_km=900", "near=1,0.5&q=x"]) expect((await get(`/venues?${bad}`)).status, bad).toBe(400);
  });

  it("turns someone else's list into our ids, and never guesses", async () => {
    const { body } = await match([
      { ref: "a", name: "The Imaginary Links", latitude: 1.002, longitude: 0.501 },
      { ref: "b", name: "Somewhere Else Entirely", latitude: 1.001, longitude: 0.5 },
      { ref: "c", name: "Imaginary Links", country: "gb" },
      { ref: "d", name: "Nowhere", latitude: 40, longitude: 40 },
    ]);
    expect(body.data.map((d: any) => [d.ref, d.verdict])).toEqual([["a", "same"], ["b", "maybe"], ["c", "maybe"], ["d", "none"]]);
    const id = body.data[0].venue_id;
    expect(body.data[1]).toMatchObject({ venue_id: null, candidates: [{ venue_id: id }] });
    expect(body.data[2]).toMatchObject({ venue_id: null, candidates: [{ venue_id: id }] });
    expect((await get("/ids/madeup/1")).body).toMatchObject({ venue_id: id, name: "Imaginary Links Golf Club" });
    expect((await get("/ids/madeup/99")).status).toBe(404);
  });

  it("refuses a list it can't use", async () => {
    for (const places of [[], [{}], [{ name: "x" }], [{ name: "x", latitude: 1 }], [{ name: "x", latitude: "1", longitude: 1 }], Array.from({ length: 51 }, () => ({ name: "x", latitude: 1, longitude: 1 })), Array.from({ length: 11 }, () => ({ name: "x", country: "GB" }))])
      expect((await match(places)).status).toBe(400);
    expect((await h.json("/v1/match", { ...post({ places: [{ name: "x", country: "GB" }] }) })).status).toBe(401);
    expect((await h.json("/v1/match", { ...post({ places: [{ name: "x", country: "GB" }] }), token: h.tokens.agent })).status).toBe(403);
  });

  it("exports every venue, a page at a time, as JSON or a spreadsheet", async () => {
    const one = (await get("/export/venues?limit=3")).body;
    const two = (await get(`/export/venues?limit=3&cursor=${one.next_cursor}`)).body;
    expect([one.data.length, two.data.length, two.next_cursor]).toEqual([3, 2, null]);
    expect(one.attribution).toHaveLength(1);
    expect([...one.data, ...two.data].find((v: any) => v.values.name === "Far Invented Park")).toMatchObject({ ids: [{ system: "madeup", value: "3" }] });
    const r = await h.fetch("/v1/export/venues?format=csv&limit=4", { token });
    expect(r.headers.get("content-type")).toContain("text/csv"); expect(r.headers.get("x-next-cursor")).toBeTruthy();
    expect((await r.text()).split("\r\n")[0]).toMatch(/^id,name,country_code/);
    expect(csv([{ a: "=1+1", b: 'x"y', c: -3.5, d: null }], ["a", "b", "c", "d"])).toBe("a,b,c,d\r\n'=1+1,\"x\"\"y\",-3.5,\r\n");
    expect((await get("/export/venues?format=xml")).status).toBe(400);
  });
});
