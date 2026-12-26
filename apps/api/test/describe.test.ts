/** The sentences the app shows about a venue, and a card's totals. Everything here is made up. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { cardSummary } from "../src/services/card-summary.js";
import { countryName, describe, type Known } from "../src/services/describe.js";
import { harness, seedVenue, VIEWER, type Harness } from "./helpers.js";

const club: Known = { name: "Fictional Dunes", country_code: "GB", region: "Fife", locality: "Madeup", holes_total: 18, designer: null, opened_year: null, kind: "course", par: null };
it("says what it knows and nothing else", () => {
  expect(describe(club, null, [])).toEqual(["Fictional Dunes is an 18-hole golf course in Madeup, Fife, the United Kingdom."]);
  expect(describe({ ...club, name: "Madeup Range", region: null, kind: "range", opened_year: 1990 }, null, [])).toEqual(["Madeup Range is a driving range in the United Kingdom."]);
  expect(describe({ ...club, name: "Somewhere", locality: null, region: null, country_code: null, kind: "unsure" }, null, [])).toEqual([]);
  expect(describe({ ...club, designer: "Ada Fictional", opened_year: 1895, par: 72 }, null, [])[1]).toBe("It opened in 1895 and was designed by Ada Fictional, and the par is 72.");
});
it("doesn't let a pitch and putt pass for a full course", () => {
  expect(describe({ ...club, name: "Madeup Pitch & Putt" }, null, [])[0]).toBe("Madeup Pitch & Putt is an 18-hole short golf course in Fife, the United Kingdom.");
});
it("counts tournaments by name", () => {
  const t = (series: string | null, year: number, name = "x") => ({ series, year, name });
  expect(describe(club, null, [t("The Invented Cup", 2001), t("The Invented Cup", 2005), t(null, 2007, "2007 Imaginary Masters")])[1]).toBe("It has hosted the Invented Cup (twice, last in 2005) and the Imaginary Masters (2007).");
});
it("puts the ground, the weather and the way there into words", () => {
  const months = [7, 8, 10, 12, 15, 18, 20, 19, 17, 13, 10, 8].map((high_c, i) => ({ month: i + 1, high_c }));
  const s = describe(club, { altitude_m: 250, relief_m: 14, setting: { in_words: "By the sea, open" }, climate: { best_months: [5, 6], best_in_words: "May to June", months }, nearby: { station: { name: "Madeup railway station, Nowhere", km: 2.3, url: null }, airports: [{ name: "Invented Airport", code: "XXX", km: 41.2, url: null }] } } as never, []);
  expect(s.slice(1)).toEqual(["The ground is gently rolling and it's open and by the sea, 250 metres above sea level.", "The best weather for golf is usually May to June, and the usual high in July is 20°C.", "Madeup station is 2.3 km away, and Invented Airport is 41 km, in a straight line."]);
});
it("names countries the way people do", () => { expect([countryName("IE"), countryName("US"), countryName("ZZZ"), countryName(null)]).toEqual(["Ireland", "the United States", null, null]); });

it("totals a card only when no hole is missing", () => {
  const hole = (number: number, par: number, value: number | null, si: number) => ({ number, par, stroke_index: si, length: value === null ? null : { value, unit: "yards" } });
  const nine = [4, 3, 5, 4, 4, 3, 4, 5, 4].map((p, i) => hole(i + 1, p, 300 + i * 10, i + 1));
  expect(cardSummary(nine)).toMatchObject({ unit: "yards", par: 36, length: 3060, front_nine: { par: 36, length: 3060 }, back_nine: null, par_3s: 2, par_4s: 5, par_5s: 2, longest_hole: 9, shortest_hole: 1, hardest_hole: 1 });
  expect(cardSummary([...nine.slice(1), hole(1, 4, null, 9)])).toMatchObject({ par: 36, length: null, longest_hole: null });
});

let h: Harness, id: string;
beforeAll(async () => { h = await harness(); id = (await seedVenue(h)).venueId; });
afterAll(() => h.stop());
it("serves it with the credit for every source used", async () => {
  const r = await h.json(`/v1/venues/${id}/about`, { token: h.tokens.read_api });
  expect(r.status).toBe(200);
  expect(r.body.text).toContain("Fictional Links Golf Club is"); expect(r.body.attribution.length).toBeGreaterThan(0);
  expect((await h.json("/v1/venues/nope/about", { token: h.tokens.read_api })).status).toBe(404);
  expect((await h.json(`/admin/api/venues/${id}/about`, { as: VIEWER })).body.sentences).toEqual(r.body.sentences);
});

it("lists pitch and putts on their own, unless one has been filed as something else", async () => {
  for (const [v, name] of [["v5", "madeup pitch and putt"], ["v6", "madeup par 3 range"]] as const) {
    await h.db.run("INSERT INTO venues (id, status, name, normalised_name, country_code, is_fixture, created_at, updated_at) VALUES (?1, 'published', ?2, ?2, 'GB', 1, '2026-01-01', '2026-01-01')", [v, name]);
    await h.db.run("INSERT INTO publications (id, root_type, root_id, version, snapshot_json, snapshot_hash, published_by, published_at, is_fixture) VALUES ('p' || ?1, 'venue', ?1, 1, '{}', ?1, 'x', '2026-01-01', 1)", [v]);
    await h.db.run("INSERT INTO published_heads (root_type, root_id, publication_id, updated_at) VALUES ('venue', ?1, 'p' || ?1, '2026-01-01')", [v]);
  }
  await h.db.run("INSERT INTO venue_sorts (venue_id, kind, sorted_at, accepted_at) VALUES ('v6', 'range', '2026-01-01', '2026-01-01')", []);
  const list = async (q: string) => (await h.json(`/v1/venues?${q}`, { token: h.tokens.read_api })).body.data.map((v: { id: string; short_course: boolean }) => [v.id, v.short_course]);
  expect(await list("kind=short_course")).toEqual([["v5", true]]);
  expect(await list("q=madeup")).toEqual([["v5", true], ["v6", false]]);
});
