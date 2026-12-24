/** The guide, Wedge's own club list and the private Business page. Every club, amount and count here is made up. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EDITION, findGuide, GUIDE } from "../src/content/guide.js";
import { D1Adapter } from "../src/lib/db.js";
import { sortNamed } from "../src/services/organise.js";
import { ADMIN, harness, post, put, REVIEWER, VIEWER, type Harness } from "./helpers.js";

let h: Harness, said: unknown = {}, prompts: string[] = [];
const AI = { run: async (_m: string, o: { messages: { content: string }[] }) => { prompts.push(o.messages.map((m) => m.content).join("\n")); return { choices: [{ message: { content: JSON.stringify(said) } }] }; } } as unknown as Ai;
beforeAll(async () => { h = await harness({ AI }); });
afterAll(() => h.stop());

describe("the guide", () => {
  it("has one entry per id, a rule number on every rule and no empty text", () => {
    expect(new Set(GUIDE.map((g) => g.id)).size).toBe(GUIDE.length);
    for (const g of GUIDE) { expect(g.text.length, g.id).toBeGreaterThan(10); if (g.kind === "rule") expect(g.rule && g.penalty, g.id).toBeTruthy(); expect(`${g.title} ${g.text}`, g.id).not.toMatch(/[—–]/); }
  });
  it("finds an entry the way people ask", () => {
    for (const [q, id] of [["I lost my ball", "rule-lost-ball"], ["ball in water hazard", "rule-penalty-area"], ["can I leave the pin in", "rule-flagstick"], ["what is texas scramble", "format-scramble"], ["gimme", "rule-concessions"], ["GIR", "word-green-in-regulation"], ["puddle", "rule-temporary-water"]] as const)
      expect(findGuide(q).slice(0, 4).map((g) => g.id), q).toContain(id);
    expect(findGuide("zzzz")).toEqual([]);
    expect(findGuide("", "format").every((g) => g.kind === "format")).toBe(true);
  });
  it("is in the Data API, for assistants and for people who sign in", async () => {
    const list = await h.json("/v1/guide?q=lost+ball&kind=rule", { token: h.tokens.read_api });
    expect(list.body).toMatchObject({ edition: EDITION, data: [{ id: "rule-lost-ball", rule: "18.2" }, ...list.body.data.slice(1)] });
    expect((await h.json("/v1/guide/format-skins", { token: h.tokens.read_api })).body.title).toBe("Skins");
    expect((await h.json("/v1/guide/nope", { token: h.tokens.read_api })).status).toBe(404);
    expect((await h.json("/v1/guide?kind=castle", { token: h.tokens.read_api })).status).toBe(400);
    expect((await h.json("/v1/guide")).status).toBe(401);
    expect((await h.json("/admin/api/guide", { as: VIEWER })).body.entries).toHaveLength(GUIDE.length);
  });
});

describe("Wedge's own club list", () => {
  it("shows a club that needs its specs, and never in the Data API", async () => {
    await h.env.BRAIN_DB!.batch(["Fictional Blade", "Imaginary Mallet"].map((n, i) => h.env.BRAIN_DB!.prepare("INSERT INTO named_models (id, brand, name, year, source, added_at) VALUES (?, 'Madeup Golf', ?, ?, 'test', '2026-01-01')").bind(`m${i}`, n, i ? null : 2020)));
    const list = (await h.json("/admin/api/equipment", { as: VIEWER })).body.equipment;
    expect(list).toMatchObject([{ id: "named:m0", brand: "Madeup Golf", model_year: 2020, named: true }, { id: "named:m1", model_year: null }]);
    expect((await h.json("/admin/api/equipment?q=mallet", { as: VIEWER })).body.equipment).toHaveLength(1);
    expect(JSON.stringify((await h.json("/v1/equipment", { token: h.tokens.read_api })).body)).not.toContain("Madeup");
  });
  it("lets the AI say what kind of club each is, once, and keeps no guesses", async () => {
    said = { models: [{ n: 1, type: "irons" }, { n: 2, type: "unsure" }, { n: 3, type: "putter" }, { n: 1.5, type: "castle" }] };
    const db = new D1Adapter(h.env.CORE_DB);
    expect(await sortNamed(h.env, db)).toBe(2);
    expect((await h.json("/admin/api/equipment", { as: VIEWER })).body.equipment.map((m: { category: string }) => m.category)).toEqual(["irons", null]);
    expect(await sortNamed(h.env, db)).toBe(0);
  });
});

describe("the Business page", () => {
  const month = { so_far: false, source: "Made-up figures", figures: [{ key: "revenue_cash", label: "Revenue", value: 100.5, unit: "GBP" }, { key: "active_users", label: "Active golfers", value: 7 }] };
  it("is for admins only, whichever way in", async () => {
    for (const as of [VIEWER, REVIEWER]) {
      expect((await h.json("/admin/api/business", { as })).status).toBe(403);
      expect((await h.json("/admin/api/business/costs", { ...post({}), as })).status).toBe(403);
      expect((await h.json("/admin/api/business/figures/2026-01", { ...put(month), as })).status).toBe(403);
    }
    for (const token of Object.values(h.tokens)) expect((await h.json("/admin/api/business", { token })).status).toBeGreaterThanOrEqual(401);
    expect((await h.json("/v1/business", { token: h.tokens.read_api })).status).toBe(404);
  });
  it("works out what's left only when a month has both sides", async () => {
    expect((await h.json("/admin/api/business/figures/2026-01", { ...put(month), as: ADMIN })).body).toEqual({ period: "2026-01", saved: 2 });
    await h.json("/admin/api/business/figures/2026-02", { ...put({ ...month, so_far: true }), as: ADMIN });
    expect((await h.json("/admin/api/business/costs", { ...post({ date: "2026-01-14", what: "Fictional server", category: "hosting", net: "40.25", vat: "8.05" }), as: ADMIN })).status).toBe(201);
    const res = await h.json("/admin/api/business", { as: ADMIN });
    expect(res.res.headers.get("cache-control")).toBe("no-store");
    expect(res.body.months).toMatchObject([{ period: "2026-02", so_far: true, revenue: 100.5, spend: null, left: null }, { period: "2026-01", revenue: 100.5, spend: 40.25, left: 60.25 }]);
    expect(res.body.spend).toMatchObject({ total: 40.25, by: [{ category: "hosting", net: 40.25 }] });
    const log = JSON.stringify((await h.json("/admin/api/audit", { as: VIEWER })).body);
    expect(log).toContain("business.cost_added"); expect(log).not.toMatch(/40\.25|Fictional server|100\.5/);
  });
  it("turns away bad amounts, dates and keys, and removes a cost", async () => {
    const cost = { date: "2026-01-14", what: "x", category: "hosting", net: 1 };
    for (const bad of [{ net: "lots" }, { net: -1 }, { net: null }, { date: "14/01/2026" }, { category: "castle" }]) expect((await h.json("/admin/api/business/costs", { ...post({ ...cost, ...bad }), as: ADMIN })).status, JSON.stringify(bad)).toBe(400);
    for (const bad of [{ figures: [] }, { figures: [{ key: "A b", label: "x", value: 1 }] }, { figures: [{ key: "ab", label: "x", value: "1" }] }, { figures: [month.figures[0], month.figures[0]] }]) expect((await h.json("/admin/api/business/figures/2026-01", { ...put({ ...month, ...bad }), as: ADMIN })).status).toBe(400);
    expect((await h.json("/admin/api/business/figures/2026-13", { ...put(month), as: ADMIN })).status).toBe(400);
    const { costs } = (await h.json("/admin/api/business", { as: ADMIN })).body;
    expect((await h.json(`/admin/api/business/costs/${costs[0].id}`, { method: "DELETE", as: ADMIN })).status).toBe(204);
    expect((await h.json(`/admin/api/business/costs/${costs[0].id}`, { method: "DELETE", as: ADMIN })).status).toBe(404);
  });
  it("never reaches the AI", () => { expect(prompts.join()).not.toMatch(/100\.5|Fictional server/); });
});
