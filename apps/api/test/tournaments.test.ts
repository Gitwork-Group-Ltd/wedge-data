import { afterAll, beforeAll, expect, it } from "vitest";
import { D1Adapter } from "../src/lib/db.js";
import { fit, tournamentsAt } from "../src/services/tournaments.js";
// @ts-expect-error plain JS script
import { readEvents, series } from "../scripts/tournaments-file.mjs";
import { ADMIN, fixtureSource, harness, post, VIEWER, type Harness } from "./helpers.js";

let h: Harness, db: D1Adapter;
beforeAll(async () => {
  h = await harness(); db = new D1Adapter(h.env.CORE_DB);
  const venue = (id: string, name: string, lat: number) => db.run("INSERT INTO venues (id, status, name, normalised_name, country_code, latitude, longitude, is_fixture, created_at, updated_at) VALUES (?1, 'published', ?2, lower(?2), 'GB', ?3, -40, 1, '2026-01-01', '2026-01-01')", [id, name, lat]);
  await venue("dunes", "Fictional Dunes Golf Club", 50.001); await venue("heath", "Fictional Dunes Heath Golf Club", 50.003);
  const row = (id: string, year: number, place: string, at: number, winners: string | null) => db.run("INSERT INTO tournaments (id, name, series, year, winners, place, at_course, country_code, latitude, longitude, data_date) VALUES (?, ?, 'Invented Cup', ?, ?, ?, ?, 'GB', 50, -40, '2026-01-01')", [id, `${year} Invented Cup`, year, winners, place, at]);
  await row("Q1", 1999, "Fictional Dunes Golf Club", 1, "Ann Example"); await row("Q2", 2001, "Fictional Dunes Golf Club", 1, null); await row("Q3", 2003, "Madeup", 0, "Bo Example");
});
afterAll(() => h.stop());

it("reads Wikidata's answer without making anything up", () => {
  const row = (o: object) => ({ e: "http://www.wikidata.org/entity/Q9", name: "1999 Invented Cup", start: "1999-01-01T00:00:00Z", place: "Madeup", ...o });
  const [t] = readEvents([row({}), row({ place: "Fictional Dunes", isgolf: "x", coord: "Point(-40.1234567 50)", country: "GB", winners: "Ann Example|Ann Example" })], "2026-01-01");
  // The first of January is Wikidata's way of saying only the year is known, and a course beats a town.
  expect(t).toMatchObject({ id: "Q9", year: 1999, starts_on: null, winners: "Ann Example", place: "Fictional Dunes", at_course: 1, latitude: 50, longitude: -40.12346 });
  expect(readEvents([row({ winners: "a|b|c|d" }), row({ e: "Q9; DROP" }), row({ name: "Invented Games 1999" }), row({ name: "Cup", start: "" })], "2026-01-01")).toEqual([]);
  expect(["1926 Open Championship", "2024 U.S. Women's Open Golf Championship", "1987 World Cup of Golf", "45th Invented Cup"].map(series)).toEqual(["The Open Championship", "U.S. Women's Open", "World Cup of Golf", "Invented Cup"]);
});

it("doesn't give a neighbour someone else's history", () => {
  const spot = { place: "Fictional Dunes Golf Club", latitude: 50, longitude: -40 }, at = (name: string, latitude: number) => fit(spot, { id: "x", name, latitude, longitude: -40 });
  expect(at("Fictional Dunes Golf Club", 50.03)).toBe(1);
  expect(at("Fictional Dunes Golf Club", 50.06)).toBe(0);
  expect(at("Fictional Dunes Heath Golf Club", 50.003)).toBe(0);
  expect(at("Dunes Golf Club", 50.03)).toBe(0);
  expect(at("Another Place Golf Club", 50)).toBe(0);
});

it("shows a venue's tournaments only once Wikidata is approved, and only to its own venue", async () => {
  const ask = async (path: string) => (await h.json(path, { token: h.tokens.read_api })).body;
  const { id } = (await h.json("/admin/api/sources", { ...post({ ...fixtureSource, name: "Wikidata" }), as: ADMIN })).body;
  expect((await ask("/v1/tournaments")).data).toEqual([]);
  expect((await h.json(`/admin/api/sources/${id}/review`, { ...post({ status: "approved" }), as: ADMIN })).status).toBe(200);
  const all = await ask("/v1/tournaments?q=invented&limit=2");
  expect(all).toMatchObject({ total: 3, next_cursor: "2" });
  expect(all.data.map((t: { id: string; venue_id: string | null }) => [t.id, t.venue_id])).toEqual([["Q3", null], ["Q2", "dunes"]]);
  expect((await ask("/v1/tournaments?q=ann%20dunes")).data).toHaveLength(1);
  expect((await ask("/v1/tournaments?year=abc")).error.code).toBe("invalid_field");
  const at = (id: string, name: string, latitude: number) => tournamentsAt(db, { id, name, latitude, longitude: -40 });
  expect((await at("dunes", "Fictional Dunes Golf Club", 50.001)).map((t) => t.year)).toEqual([2001, 1999]);
  expect(await at("heath", "Fictional Dunes Heath Golf Club", 50.003)).toEqual([]);
  expect((await h.json("/admin/api/tournaments", { as: VIEWER })).body.data).toHaveLength(3);
  expect((await h.json("/v1/tournaments")).status).toBe(401);
});
