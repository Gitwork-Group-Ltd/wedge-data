import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { D1Adapter } from "../src/lib/db.js";
import { compareCards } from "../src/services/check.js";
import { ADMIN, CARD, courseClaims, fixtureSource, harness, post, seedVenue, submitCourse, VIEWER, type Harness } from "./helpers.js";

// Made-up cards for a made-up club.
const theirs = (over: { par?: number[]; metres?: boolean } = {}) => ({
  unit: over.metres ? "metres" as const : "yards" as const,
  par: { men: over.par ?? CARD.pars, women: [] }, si: { men: CARD.si, women: [] },
  tees: [{ name: "Red", colour: null, lengths: CARD.yards.map((y) => y - 60), rating: { men: null, women: null }, slope: { men: null, women: null } },
    { name: "Medal", colour: null, lengths: CARD.yards.map((y) => (over.metres ? Math.round(y / 1.0936133) : y)), rating: { men: null, women: null }, slope: { men: null, women: null } }],
});
const ours = {
  holes_count: 9, par_total: 36, tee_sets: [{ id: "w", name: "White", par_total: null, length_total: null, unit: null, course_rating: null, slope_rating: null }],
  holes: CARD.pars.map((par, i) => ({ number: i + 1, par, tees: [{ tee_set_id: "w", par: null, stroke_index: CARD.si[i]!, length: CARD.yards[i]!, unit: "yards" as const }] })),
};

describe("a second opinion on a scorecard", () => {
  it("finds the matching tee whatever it's called, in either unit", () => {
    for (const metres of [false, true]) expect(compareCards(ours, "Main", theirs({ metres }))).toEqual({ verdict: "agrees", course: "Main", pars: { same: 9, of: 9 }, stroke_indexes: { same: 9, of: 9 }, lengths: { same: 9, of: 9 }, differences: [] });
  });
  it("doesn't agree over one wrong par, a missing hole or half a card", () => {
    const wrong = compareCards(ours, null, theirs({ par: [5, ...CARD.pars.slice(1)] }));
    expect(wrong).toMatchObject({ verdict: "differs", differences: ["Hole 1 par: 4 here, 5 there"] });
    expect(compareCards(ours, null, theirs({ par: CARD.pars.slice(0, 8) })).verdict).toBe("differs");
    expect(compareCards({ ...ours, holes: ours.holes.slice(0, 6) }, null, theirs()).verdict).toBe("differs");
  });
  it("says there's nothing to compare for an empty card", () => {
    expect(compareCards(ours, null, {} as never).verdict).toBe("none");
  });

  describe("in Review", () => {
    let h: Harness, lic: D1Adapter, good: string, bad: string;
    const check = async (id: string) => (await h.json(`/admin/api/proposals/${id}/check`, { as: VIEWER })).body;
    beforeAll(async () => {
      h = await harness();
      lic = new D1Adapter(h.env.LICENSED_DB!);
      const ids = await seedVenue(h);
      await lic.run("INSERT INTO lic_clubs (id, wedge_id, linked, name, norm, country_code, latitude, longitude, detail_json, updated_at) VALUES ('p:1', ?, 1, 'Made-up', 'made up', 'GB', 1, 1, '{}', '')", [ids.venueId]);
      for (const [id, card] of [["p:11", theirs({ par: [3, 3, 3, 3, 3, 3, 3, 3, 3] })], ["p:12", theirs()]] as const) await lic.run("INSERT INTO lic_courses (id, club_id, name, has_card, card_json, updated_at) VALUES (?, 'p:1', ?, 1, ?, '')", [id, id, JSON.stringify(card)]);
      good = (await submitCourse(h, ids, "good", courseClaims(ids.recordId))).body.id;
      bad = (await submitCourse(h, ids, "bad", courseClaims(ids.recordId, { si: [9, 3, 1, 5, 7, 8, 4, 2, 6], name: "Other" }))).body.id;
    });
    afterAll(() => h.stop());

    it("shows nothing until the provider's source is approved", async () => {
      expect(await check(good)).toMatchObject({ verdict: "none", ready: false });
    });
    it("picks the right one of a club's courses, and is only ready when all is well", async () => {
      const s = (await h.json("/admin/api/sources", { ...post({ ...fixtureSource, name: "Made-up provider", kind: "provider_reference" }), as: ADMIN })).body.id;
      await h.json(`/admin/api/sources/${s}/review`, { ...post({ status: "approved" }), as: ADMIN });
      expect(await check(good)).toMatchObject({ verdict: "agrees", course: "p:12", ready: true });
      expect(await check(bad)).toMatchObject({ verdict: "differs", stroke_indexes: { same: 7, of: 9 }, ready: false });
      expect((await h.json(`/admin/api/proposals/${good}/publish`, { ...post({ approve_all: true, warning_acks: [] }), as: ADMIN })).status).toBe(201);
      expect(await check(good)).toMatchObject({ verdict: "agrees", ready: false }); // already published
    });
    it("needs a sign-in, and never reaches an assistant or the Data API", async () => {
      expect((await h.json(`/admin/api/proposals/${good}/check`)).status).toBe(401);
      expect((await h.json(`/agent/proposals/${good}/check`, { token: h.tokens.agent })).status).toBe(404);
    });
  });
});
