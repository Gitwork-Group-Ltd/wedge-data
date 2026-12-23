import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN, courseClaims, fixtureSource, harness, post, REVIEWER, seedVenue, submitCourse, VIEWER, type Harness } from "./helpers.js";

/** Gate 1: a fictional course goes end to end, unauthorised approval fails, rollback works. */
describe("fictional course end to end", () => {
  let h: Harness;
  let ids: Awaited<ReturnType<typeof seedVenue>>;
  let courseId: string;
  let firstPublication: string;

  beforeAll(async () => {
    h = await harness();
    ids = await seedVenue(h);
  });
  afterAll(() => h.stop());

  it("submits, reviews, publishes and serves a course", async () => {
    const p = await submitCourse(h, ids, "course-1", courseClaims(ids.recordId));
    expect(p.status).toBe(201);
    courseId = p.body.root_id;

    const read = { token: h.tokens.read_api };
    expect((await h.json(`/v1/courses/${courseId}`, read)).status).toBe(404); // nothing before approval

    const detail = await h.json(`/admin/api/proposals/${p.body.id}`, { as: REVIEWER });
    expect(detail.body.issues).toEqual([]);
    expect(detail.body.claims).toHaveLength(34);
    expect(detail.body.claims[0].source.name).toContain("Fictional");

    const pub = await h.json(`/admin/api/proposals/${p.body.id}/publish`, { ...post({ approve_all: true, note: "Checked against card" }), as: REVIEWER });
    expect(pub.status).toBe(201);
    expect(pub.body.version).toBe(1);
    firstPublication = pub.body.publication_id;

    const course = await h.json(`/v1/courses/${courseId}`, read);
    expect(course.status).toBe(200);
    expect(course.body.values).toMatchObject({ name: "Fictional Links", holes_count: 9, par_total: 36 });
    const prov = course.body.provenance.name;
    expect(prov).toMatchObject({ licence: "Fictional test data", observed_at: "2026-12-20T00:00:00Z" });
    expect(prov.approved_at).toBeTruthy();
    expect(prov.approved_by).toBeUndefined(); // reviewer identity stays in the hub
    expect(course.body.attribution).toHaveLength(1);

    const card = await h.json(`/v1/courses/${courseId}/scorecard`, read);
    expect(card.body.tee_sets[0].holes[1]).toEqual({ number: 2, par: 3, stroke_index: 9, length: { value: 160, unit: "yards" } });

    const venue = await h.json(`/v1/venues/${ids.venueId}`, read);
    expect(venue.body.courses).toHaveLength(1);
    expect((await h.json("/v1/courses?q=fictional", read)).body.data).toHaveLength(1);

    // The hub's own snapshot records who approved it.
    const stored = await h.db.first<{ snapshot_json: string }>("SELECT snapshot_json FROM publications WHERE id = ?", [firstPublication]);
    expect(JSON.parse(stored!.snapshot_json).fields.name.approved_by).toBe(REVIEWER);
  });

  it("answers 304 for an unchanged ETag", async () => {
    const res = await h.fetch(`/v1/courses/${courseId}`, { token: h.tokens.read_api });
    const again = await h.fetch(`/v1/courses/${courseId}`, { token: h.tokens.read_api, headers: { "if-none-match": res.headers.get("etag")! } });
    expect(again.status).toBe(304);
  });

  it("publishes a change as version 2, then rolls back to version 1 as version 3", async () => {
    const claims = [{ target: { type: "course" }, field: "name", value: "Fictional Links (Renamed)", source_record_id: ids.recordId, observed_at: "2026-12-21T00:00:00Z" }];
    const p = await submitCourse(h, ids, "course-2", claims, courseId);
    const detail = await h.json(`/admin/api/proposals/${p.body.id}`, { as: REVIEWER });
    expect(detail.body.claims[0].current.value).toBe("Fictional Links");
    expect((await h.json(`/admin/api/proposals/${p.body.id}/publish`, { ...post({ approve_all: true }), as: REVIEWER })).body.version).toBe(2);
    const read = { token: h.tokens.read_api };
    const v2 = await h.json(`/v1/courses/${courseId}`, read);
    expect(v2.body.values.name).toBe("Fictional Links (Renamed)");
    expect(v2.body.values.holes_count).toBe(9); // untouched fields survive

    const back = await h.json(`/admin/api/courses/${courseId}/rollback`, { ...post({ publication_id: firstPublication, note: "Rename was wrong" }), as: REVIEWER });
    expect(back.body.version).toBe(3);
    expect((await h.json(`/v1/courses/${courseId}`, read)).body.values.name).toBe("Fictional Links");
    // The searchable table follows the rollback too.
    expect((await h.db.first<{ name: string }>("SELECT name FROM courses WHERE id = ?", [courseId]))!.name).toBe("Fictional Links");

    const hist = await h.json(`/admin/api/courses/${courseId}`, { as: VIEWER });
    expect(hist.body.history.map((x: any) => x.version)).toEqual([3, 2, 1]);
    const changes = await h.json("/v1/changes?since=2026-01-01T00:00:00Z", read);
    expect(changes.body.data.at(-1).change).toBe("rolled_back");
  });

  it("keeps publications and the audit log immutable", async () => {
    await expect(h.db.run("UPDATE publications SET note = 'x' WHERE id = ?", [firstPublication])).rejects.toThrow(/immutable/);
    await expect(h.db.run("DELETE FROM publications WHERE id = ?", [firstPublication])).rejects.toThrow(/immutable/);
    await expect(h.db.run("DELETE FROM audit_log")).rejects.toThrow(/append-only/);
  });

  it("creates no duplicates when a submission is replayed", async () => {
    const before = await h.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM claims");
    const again = await submitCourse(h, ids, "course-1", courseClaims(ids.recordId));
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ created: false, root_id: courseId });
    expect((await h.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM claims"))!.n).toBe(before!.n);
    expect((await h.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM courses"))!.n).toBe(1);
  });
});

describe("validation and conflicts", () => {
  let h: Harness;
  let ids: Awaited<ReturnType<typeof seedVenue>>;
  beforeAll(async () => {
    h = await harness();
    ids = await seedVenue(h);
  });
  afterAll(() => h.stop());

  it("blocks approval on errors", async () => {
    const p = await submitCourse(h, ids, "bad-slope", courseClaims(ids.recordId, { slope: 160 }));
    const r = await h.json(`/admin/api/proposals/${p.body.id}/publish`, { ...post({ approve_all: true }), as: REVIEWER });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("validation_failed");
    expect(r.body.error.details[0].code).toBe("SLOPE_RANGE");
  });

  it("needs a reason for each warning", async () => {
    const claims = courseClaims(ids.recordId).filter((c) => !(c.field === "stroke_index" && c.target.hole === 9));
    const p = await submitCourse(h, ids, "warn", claims);
    const path = `/admin/api/proposals/${p.body.id}/publish`;
    const r = await h.json(path, { ...post({ approve_all: true }), as: REVIEWER });
    expect(r.body.error.code).toBe("warnings_need_reason");
    const acks = r.body.error.details.map((i: any) => ({ code: i.code, path: i.path, reason: "Hole 9 is missing on the card" }));
    expect((await h.json(path, { ...post({ approve_all: true, warning_acks: acks }), as: REVIEWER })).status).toBe(201);
    expect((await h.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM warning_acks"))!.n).toBe(acks.length);
  });

  it("keeps conflicting values visible and refuses to publish until one is chosen", async () => {
    const claims = courseClaims(ids.recordId);
    claims.push({ target: { type: "course" }, field: "name", value: "Fictional Links Course", source_record_id: ids.recordId, observed_at: "2026-12-01T00:00:00Z" });
    const p = await submitCourse(h, ids, "conflict", claims);
    const base = `/admin/api/proposals/${p.body.id}`;
    const detail = await h.json(base, { as: REVIEWER });
    const clash = detail.body.claims.filter((c: any) => c.conflict);
    expect(clash.map((c: any) => c.value).sort()).toEqual(["Fictional Links", "Fictional Links Course"]);

    const blocked = await h.json(`${base}/publish`, { ...post({ approve_all: true }), as: REVIEWER });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe("conflicting_claims");

    const loser = clash.find((c: any) => c.value === "Fictional Links Course");
    await h.json(`${base}/claims/${loser.id}/decision`, { ...post({ decision: "reject", reason: "Old name" }), as: REVIEWER });
    const ok = await h.json(`${base}/publish`, { ...post({ approve_all: true }), as: REVIEWER });
    expect(ok.status).toBe(201);
    const course = await h.json(`/v1/courses/${p.body.root_id}`, { token: h.tokens.read_api });
    expect(course.body.values.name).toBe("Fictional Links"); // chosen, not averaged or merged
  });

  it("flags a disagreement with another open proposal", async () => {
    const a = await submitCourse(h, ids, "open-a", courseClaims(ids.recordId, { name: "Fictional North" }));
    const only = [{ target: { type: "course" }, field: "name", value: "Fictional South", source_record_id: ids.recordId, observed_at: "2026-12-20T00:00:00Z" }];
    const b = await submitCourse(h, ids, "open-b", only, a.body.root_id);
    const detail = await h.json(`/admin/api/proposals/${b.body.id}`, { as: VIEWER });
    expect(detail.body.claims[0].other_proposals[0].value).toBe("Fictional North");
  });

  it("refuses zero as a value", async () => {
    const claims = [{ target: { type: "course" }, field: "holes_count", value: 0, source_record_id: ids.recordId, observed_at: "2026-12-20T00:00:00Z" }];
    expect((await submitCourse(h, ids, "zero", claims)).body.error.code).toBe("invalid_claims");
  });

  it("needs every claim decided unless approving all, and a note to reject", async () => {
    const p = await submitCourse(h, ids, "undecided", courseClaims(ids.recordId));
    const base = `/admin/api/proposals/${p.body.id}`;
    expect((await h.json(`${base}/publish`, { ...post({}), as: REVIEWER })).body.error.code).toBe("claims_undecided");
    expect((await h.json(`${base}/reject`, { ...post({}), as: REVIEWER })).status).toBe(400);
    expect((await h.json(`${base}/reject`, { ...post({ note: "Not a real card" }), as: REVIEWER })).status).toBe(200);
    expect((await h.json(`${base}/publish`, { ...post({ approve_all: true }), as: REVIEWER })).status).toBe(409);
  });
});

describe("a source loses its permission after publishing", () => {
  it("blocks rollback and carry-over of its values until they are replaced", async () => {
    const h = await harness();
    const ids = await seedVenue(h);
    const publish = (id: string) => h.json(`/admin/api/proposals/${id}/publish`, { ...post({ approve_all: true }), as: REVIEWER });
    const first = await submitCourse(h, ids, "one", courseClaims(ids.recordId));
    const v1 = await publish(first.body.id);
    const courseId = first.body.root_id;
    const rename = (key: string, recordId: string, value: string) =>
      submitCourse(h, ids, key, [{ target: { type: "course" }, field: "name", value, source_record_id: recordId, observed_at: "2026-12-21T00:00:00Z" }], courseId);
    expect((await publish((await rename("two", ids.recordId, "Fictional Two")).body.id)).status).toBe(201);

    // A second, permitted source has a value waiting when the first one is withdrawn.
    const src = await h.json("/admin/api/sources", { ...post({ ...fixtureSource, name: "Second fictional source" }), as: ADMIN });
    await h.json(`/admin/api/sources/${src.body.id}/review`, { ...post({ status: "approved" }), as: ADMIN });
    const rec = await h.json("/pipeline/source-records", { ...post({ source_id: src.body.id, fetched_at: "2026-12-20T00:00:00Z", idempotency_key: "r2" }), token: h.tokens.pipeline });
    const three = await rename("three", rec.body.id, "Fictional Three");
    await h.json(`/admin/api/sources/${ids.sourceId}/review`, { ...post({ status: "rejected" }), as: ADMIN });

    const back = await h.json(`/admin/api/courses/${courseId}/rollback`, { ...post({ publication_id: v1.body.publication_id, note: "Go back" }), as: REVIEWER });
    expect(back.status).toBe(403);
    expect((await publish(three.body.id)).status).toBe(403);
    expect((await h.db.first<{ n: number }>("SELECT MAX(version) AS n FROM publications WHERE root_id = ?", [courseId]))!.n).toBe(2);
    await h.stop();
  });
});
