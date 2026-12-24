import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN, CARD, fixtureSource, harness, post, seedVenue, VIEWER, REVIEWER, type Harness } from "./helpers.js";

// A made-up card at a made-up club.
describe("scorecards an app sends in", () => {
  let h: Harness, key: string, ids: Awaited<ReturnType<typeof seedVenue>>, app: string;
  const card = (over: object = {}) => ({ venue_id: ids.venueId, course: "Fictional Links", holes: 9, unit: "yards", played_on: "2026-12-20", contributor: "golfer-1", tees: [{ name: "White", gender: "men", slope_rating: 120, holes: CARD.pars.map((par, i) => ({ hole: i + 1, par, stroke_index: CARD.si[i], length: CARD.yards[i] })) }], ...over });
  const send = (over: object = {}, token = key) => h.json("/intake/scorecards", { ...post(card(over)), token });
  const act = (id: string, what: string, body = {}) => h.json(`/admin/api/integrations/${id}/${what}`, { ...post(body), as: ADMIN });
  const all = (sql: string, p: unknown[] = []) => h.db.all<any>(sql, p as never);

  beforeAll(async () => {
    h = await harness();
    ids = await seedVenue(h);
    const s = (await h.json("/admin/api/sources", { ...post({ ...fixtureSource, name: "Fictional app cards" }), as: ADMIN })).body.id;
    await h.json(`/admin/api/sources/${s}/review`, { ...post({ status: "approved" }), as: ADMIN });
    app = (await h.json("/admin/api/integrations", { ...post({ name: "Fictional app", kind: "push", purpose: "import", source_id: s, provides: "Scorecards" }), as: ADMIN })).body.id;
    key = (await act(app, "key")).body.token;
    await h.db.run("UPDATE sources SET kind = 'user_contributed' WHERE id = ?", [s]);
    await h.db.run("UPDATE venues SET is_fixture = 0", []);
  });
  afterAll(() => h.stop());

  it("stays shut until someone switches the connection on", async () => {
    expect((await send()).status).toBe(403);
    await act(app, "enabled", { enabled: true });
    expect((await send({}, h.tokens.intake)).status).toBe(403);
    expect((await send({}, h.tokens.pipeline)).status).toBe(403);
    expect(await all("SELECT id FROM proposals WHERE root_type = 'course'")).toHaveLength(0);
  });

  it("keeps the printed numbers and nothing about the golfer", async () => {
    const r = await send({ player_name: "Pat Example", scores: [5, 6], email: "pat@example.test", contributor: "pat@example.test" });
    expect(r).toMatchObject({ status: 201, body: { status: "new", venue_id: ids.venueId } });
    const held = JSON.stringify([await all("SELECT * FROM source_records"), await all("SELECT * FROM claims"), await all("SELECT * FROM proposals"), await all("SELECT * FROM audit_log")]);
    expect(held).not.toMatch(/Pat Example|pat@/);
    expect((await all("SELECT COUNT(*) n FROM claims WHERE field IN ('par','stroke_index','length') AND proposal_id IN (SELECT id FROM proposals WHERE root_type='course')"))[0].n).toBe(27);
  });

  it("counts golfers who send the same card, once each, without asking for another review", async () => {
    expect((await send({ contributor: "golfer-2", played_on: "2026-12-21" })).body.status).toBe("seen");
    expect((await send({ contributor: "golfer-2" })).body.status).toBe("seen");
    const [p, ...more] = await all("SELECT id FROM proposals WHERE root_type = 'course'");
    expect(more).toHaveLength(0);
    expect((await h.json(`/admin/api/proposals/${p.id}/check`, { as: VIEWER })).body).toMatchObject({ golfers: 2, verdict: "none" });
  });

  it("puts a different card for the same course next to it, not in a new course", async () => {
    const r = await send({ tees: [{ name: "Yellow", holes: CARD.pars.map((par, i) => ({ hole: i + 1, par, stroke_index: CARD.si[i], length: CARD.yards[i]! - 20 })) }] });
    expect(r.body.status).toBe("new");
    const ps = await all("SELECT id, root_id FROM proposals WHERE root_type = 'course' ORDER BY created_at");
    expect(ps).toHaveLength(2); expect(new Set(ps.map((p: any) => p.root_id)).size).toBe(1);
    const pub = await h.json(`/admin/api/proposals/${ps[0].id}/publish`, { ...post({ approve_all: true }), as: REVIEWER });
    expect(pub.status, JSON.stringify(pub.body)).toBe(201);
  });

  it("finds the club from its name and place, and says when it can't", async () => {
    await h.db.run("UPDATE venues SET latitude = 1, longitude = 1", []);
    expect((await send({ venue_id: undefined, club: { name: "Fictional Links", latitude: 1.001, longitude: 1 } })).body.venue_id).toBe(ids.venueId);
    expect((await send({ venue_id: undefined, club: { name: "Nothing Like It", latitude: 1.001, longitude: 1 } }))).toMatchObject({ status: 422 });
    expect((await send({ venue_id: undefined, club: { name: "Fictional Links", latitude: 50, longitude: 1 } }))).toMatchObject({ status: 422 });
    expect((await send({ course: undefined, course_id: "nope" })).status).toBe(404);
  });

  it("refuses a card that isn't one", async () => {
    const holes = card().tees[0]!.holes;
    for (const bad of [{ unit: "feet" }, { tees: [] }, { tees: [{ name: "White", holes: holes.slice(0, 3) }] }, { tees: [{ name: "White", holes: [...holes, holes[0]] }] }, { tees: [{ name: "White", holes }, { name: "white tees", holes }] }, { played_on: "2099-01-01" }, { venue_id: undefined }])
      expect((await send(bad)).status, JSON.stringify(bad).slice(0, 60)).toBe(400);
    expect((await send({ tees: [{ name: "White", holes: holes.map((x) => ({ ...x, par: 40 })) }] })).status).toBe(422);
  });
});
