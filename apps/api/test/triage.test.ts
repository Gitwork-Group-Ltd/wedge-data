/** Review sorts itself: what passed, what needs a person, and what can't be published. Every club here is made up. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { D1Adapter } from "../src/lib/db.js";
import { setAutopilot, autopilotTurn } from "../src/services/autopilot.js";
import { adviseNext, readAdvice } from "../src/services/triage.js";
import { ADMIN, fixtureSource, harness, post, REVIEWER, VIEWER, type Harness } from "./helpers.js";

describe("review sorts itself", () => {
  let h: Harness, db: D1Adapter, answer: unknown;
  const asked: string[] = [], src: Record<string, string> = {};
  const source = async (name: string, over = {}) => {
    const id = (await h.json("/admin/api/sources", { ...post({ ...fixtureSource, name, ...over }), as: ADMIN })).body.id as string;
    await h.json(`/admin/api/sources/${id}/review`, { ...post({ status: "approved" }), as: ADMIN });
    src[name] = id;
    await h.db.run("INSERT INTO source_records (id, source_id, fetched_at, idempotency_key, created_by, created_at, is_fixture) VALUES (?1, ?2, '2026-01-01', ?1, 'x', '2026-01-01', 1)", [name, id]);
  };
  const claim = (rec: string, field: string, value: unknown, key?: string) => ({ target: key ? { type: "equipment_variant", variant_key: key } : { type: "equipment_model" }, field, value, source_record_id: rec, observed_at: "2026-01-01T00:00:00Z", evidence: key ? `${value} degrees` : undefined });
  const send = async (rec: string, name: string, lofts: [string, number][], key = name) =>
    (await h.json("/pipeline/proposals", { ...post({ idempotency_key: key, title: name, root_type: "equipment", claims: [claim(rec, "brand", "Fictional Forge"), claim(rec, "name", name), claim(rec, "category", "driver"), ...lofts.map(([r, n]) => claim(r, "loft_deg", n, "9"))] }), token: h.tokens.pipeline })).body as { id: string; root_id: string };
  const review = async () => { let r; do r = (await h.json("/admin/api/review", { as: VIEWER })).body; while (r.left); return r; };
  const titles = (l: { title: string }[]) => l.map((x) => x.title);

  beforeAll(async () => {
    h = await harness({ AI: { run: async (_: string, i: { messages: { content: string }[] }) => { asked.push(i.messages[0]!.content); return { response: answer, usage: { prompt_tokens: 1, completion_tokens: 1 } }; } } as never });
    db = new D1Adapter(h.env.CORE_DB);
    await setAutopilot(db, ADMIN, false);
    await source("Open maker"); await source("Second maker"); await source("Closed maker", { can_redistribute: false });
  });
  afterAll(() => h.stop());

  it("puts each one in the right pile, and says why in words", async () => {
    await send("Open maker", "Clear", [["Open maker", 9]]);
    await send("Open maker", "Torn", [["Open maker", 9], ["Second maker", 10]]);
    await send("Open maker", "Odd", [["Open maker", 40]]);
    await send("Closed maker", "Private", [["Closed maker", 9]]);
    await send("Open maker", "Mixed", [["Closed maker", 9]]);
    const r = await review();
    expect(titles(r.ready)).toEqual(["Clear"]);
    expect(titles(r.look)).toEqual(["Torn", "Odd", "Mixed"]);
    expect(r.look[0].reasons).toEqual([{ kind: "choose", text: expect.stringMatching(/^Loft on the 9: (9° or 10°|10° or 9°)$/) }]);
    expect(r.look[1].reasons[0]).toMatchObject({ kind: "check" });
    expect(r.look[2].reasons[0].text).toBe("Some of it comes from Closed maker, which can't be published");
    expect(r.kept).toEqual([{ source: "Closed maker", root_type: "equipment", n: 1, approved: 1 }]);
    expect((await h.json("/admin/api/overview", { as: VIEWER })).body.waiting).toBe(4);
  });

  it("lets people who sign in see a club that can't be published, and nobody else", async () => {
    const list = (await h.json("/admin/api/equipment", { as: VIEWER })).body.equipment;
    const m = list.find((e: any) => e.natural_key.endsWith("private"));
    expect(m).toMatchObject({ version: null, waiting: 0, brand: "Fictional Forge", name: "Private", category: "driver", variants: 1 });
    expect((await h.json("/admin/api/equipment?q=private", { as: VIEWER })).body.clubs).toEqual([{ model_id: m.id, key: "9", values: { loft_deg: 9 } }]);
    const d = (await h.json(`/admin/api/equipment/${m.id}`, { as: VIEWER })).body;
    expect(d).toMatchObject({ current: null, kept: { source: "Closed maker", can_publish: false } });
    expect(d.kept.snapshot.variants[0].fields.loft_deg.value).toBe(9);
    expect((await h.json(`/v1/equipment/${m.id}`, { token: h.tokens.read_api })).status).toBe(404);
  });

  it("asks the AI only what a person would have to decide, and does nothing until someone agrees", async () => {
    answer = { verdict: "publish", why: "The maker's own page is newer.", picks: [{ question: 1, option: "b" }] };
    expect(await adviseNext(h.env, db)).toBe(true);
    expect(asked).toHaveLength(1); expect(asked[0]).toMatch(/[ab]: 9° \(from Open maker/); expect(asked[0]).not.toContain("Closed maker");
    const torn = (await review()).look[0];
    expect(torn.advice).toEqual({ verdict: "publish", why: "The maker's own page is newer.", picks: [expect.stringMatching(/^Loft on the 9: (9|10)°$/)] });
    expect(await h.db.all("SELECT id FROM publications", [])).toEqual([]);
    const yes = (seen: string, as = REVIEWER) => h.json(`/admin/api/review/${torn.id}/accept`, { ...post({ advised_at: seen }), as });
    expect((await yes(torn.advised_at, VIEWER)).status).toBe(403);
    expect((await yes("2020-01-01")).status).toBe(409);
    expect((await yes(torn.advised_at)).body).toEqual({ published: true });
    const p = await h.db.first<{ snapshot_json: string; published_by: string; note: string }>("SELECT snapshot_json, published_by, note FROM publications", []);
    expect(p).toMatchObject({ published_by: REVIEWER, note: "AI suggestion accepted: The maker's own page is newer." });
    expect(`Loft on the 9: ${JSON.parse(p!.snapshot_json).variants[0].fields.loft_deg.value}°`).toBe(torn.advice.picks[0]);
  });

  it("gives a reason for an odd value, and keeps quiet about rights", async () => {
    answer = { verdict: "unsure", why: "Forty degrees is a wedge's loft.", picks: [] };
    await adviseNext(h.env, db);
    const [odd, mixed] = (await review()).look;
    expect(odd.advice).toEqual({ verdict: "unsure", why: "Forty degrees is a wedge's loft.", picks: [] });
    expect((await h.json(`/admin/api/review/${odd.id}/accept`, { ...post({ advised_at: odd.advised_at }), as: REVIEWER })).status).toBe(400);
    await adviseNext(h.env, db);
    expect(asked).toHaveLength(2);
    expect(mixed.advice).toBeNull();
    expect(await adviseNext(h.env, db)).toBe(false);
  });

  it("won't take half an answer", () => {
    const c = (id: string, value: number) => ({ id, entity_id: "v", entity_type: "equipment_variant", label: "9", field: "loft_deg", value, unit: null, status: "pending", conflict: true, current: null, source: { id: "s", name: "S" }, observed_at: "2026-01-01", evidence: null, other_proposals: [] });
    const d = { claims: [c("x", 9), c("y", 10)], issues: [] } as never;
    for (const picks of [[], [{ question: 1, option: "z" }], [{ question: 1, option: "" }], [{ question: 1, option: "a" }, { question: 1, option: "b" }]]) expect(readAdvice(d, { verdict: "publish", why: "Because", picks })).toMatchObject({ verdict: "unsure", drop: [] });
    expect(readAdvice(d, { verdict: "publish", why: "Because", picks: [{ question: 1, option: "A" }] })).toMatchObject({ verdict: "publish", drop: ["y"] });
    expect(readAdvice(d, "nonsense").verdict).toBe("unsure");
  });

  it("looks again when permission arrives", async () => {
    await h.db.run("UPDATE sources SET can_redistribute = 1, updated_at = '2999-01-01' WHERE id = ?", [src["Closed maker"]!]);
    await h.json("/admin/api/review", { as: VIEWER });
    await h.db.run("UPDATE sources SET updated_at = '2026-01-01' WHERE id = ?", [src["Closed maker"]!]);
    const r = await review();
    expect(titles(r.ready)).toEqual(["Clear", "Private", "Mixed"]); expect(r.kept).toEqual([]);
  });

  it("autopilot does all of it, acts on what the AI is sure of, and asks nobody about the rest", async () => {
    await send("Open maker", "Split", [["Open maker", 9], ["Second maker", 11]]);
    await send("Open maker", "Junk", [["Open maker", 41]]);
    await review();
    answer = { verdict: "publish", why: "Two sources say so.", picks: [{ question: 1, option: "a" }] };
    await adviseNext(h.env, db);
    answer = { verdict: "reject", why: "No driver has that loft.", picks: [] };
    await adviseNext(h.env, db);
    await autopilotTurn(h.env, db);
    expect(await h.db.all("SELECT id FROM proposals WHERE decided_by = 'autopilot'", [])).toEqual([]);
    await setAutopilot(db, ADMIN, true);
    for (let i = 0; i < 7; i++) await autopilotTurn(h.env, db);
    const r = await review();
    expect(r.pilot).toBe(true); expect(titles(r.ready)).toEqual([]); expect(titles(r.look)).toEqual(["Odd"]);
    expect(Object.fromEntries(r.done.map((d: any) => [d.title, d.state]))).toEqual({ Clear: "approved", Private: "approved", Mixed: "approved", Split: "approved", Junk: "rejected" });
    expect((await h.json("/admin/api/overview", { as: VIEWER })).body.waiting).toBe(0);
  });

  it("never renames a live venue by itself, however sure the AI is", async () => {
    const at = "2026-01-01T00:00:00Z";
    const venue = async (key: string, values: Record<string, unknown>, root_id?: string) => (await h.json("/pipeline/proposals", { ...post({ idempotency_key: key, title: key, root_type: "venue", root_id, claims: Object.entries(values).map(([field, value]) => ({ target: { type: "venue" }, field, value, source_record_id: "Open maker", observed_at: at })) }), token: h.tokens.pipeline })).body as { id: string; root_id: string };
    const place = { country_code: "GB", latitude: 51, longitude: -1 };
    const first = await venue("first", { name: "Invented Park Golf Club", ...place });
    for (let i = 0; i < 3; i++) await autopilotTurn(h.env, db);
    const live = (await h.db.first<{ id: string; status: string }>("SELECT v.id, v.status FROM venues v JOIN proposals p ON p.root_id = v.id WHERE p.id = ?", [first.id]))!;
    expect(live.status).toBe("published");
    // Next door to one we have, so it could be the same place under another name.
    const twin = await venue("twin", { name: "Invented Park", ...place, latitude: 51.001 });
    const renamed = await venue("renamed", { name: "Another Name Golf Club" }, live.id);
    answer = { verdict: "publish", why: "Sure of it.", picks: [] };
    for (let i = 0; i < 6; i++) { await adviseNext(h.env, db); await autopilotTurn(h.env, db); }
    for (const p of [twin, renamed]) expect(await h.db.first("SELECT state FROM proposals WHERE id = ?", [p.id])).toEqual({ state: "needs_review" });
    const left = (await review()).look;
    expect(left.find((l: any) => l.title === "renamed").reasons[0]).toMatchObject({ kind: "identity" });
    expect(left.find((l: any) => l.title === "twin").reasons[0].text).toBe("It's a new venue close to Invented Park Golf Club, so it could be the same place");
  });
});
