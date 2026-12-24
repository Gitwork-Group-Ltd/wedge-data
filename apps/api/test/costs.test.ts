/** What each call reads. The free plan stops the whole hub at five million rows a day, so no call may read everything. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { D1Adapter } from "../src/lib/db.js";
import { autopilotTurn } from "../src/services/autopilot.js";
import { noteCoverage } from "../src/services/coverage.js";
import { deliverDue } from "../src/services/hooks.js";
import { collectDue } from "../src/services/integrations.js";
import { findPhotos } from "../src/services/photos.js";
import { ADMIN, harness, post, seedVenue, type Harness } from "./helpers.js";

const VENUES = 3000;
let read = 0;
/** Counts what D1 says it read. */
function counted(db: D1Database): D1Database {
  const add = (r: D1Result) => { read += r.meta.rows_read ?? 0; return r; };
  const wrap = (s: D1PreparedStatement): D1PreparedStatement => ({
    bind: (...p: unknown[]) => wrap(s.bind(...p)), all: async () => add(await s.all()), run: async () => add(await s.run()),
    first: async () => add(await s.all()).results[0] ?? null, raw: () => s.raw(), inner: s,
  }) as unknown as D1PreparedStatement;
  return { prepare: (q: string) => wrap(db.prepare(q)), batch: async (l: D1PreparedStatement[]) => (await db.batch(l.map((s) => (s as unknown as { inner: D1PreparedStatement }).inner))).map(add) } as unknown as D1Database;
}

let h: Harness;
const id = "01a00000-0000-7000-8000-000000000010";
const cost = async (path: string, init: object) => { read = 0; const r = await h.json(path, init); expect(r.status, `${path} ${JSON.stringify(r.body).slice(0, 200)}`).toBe(200); return read; };

beforeAll(async () => {
  h = await harness();
  await seedVenue(h);
  const n = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${VENUES})`;
  const vid = "printf('01a00000-0000-7000-8000-%012d', i)", pid = "printf('01a%05x-0000-7000-9000-%012d', i, i)", at = "strftime('%Y-%m-%dT%H:%M:%fZ', '2026-11-01', '+' || i || ' minutes')";
  await h.db.run(`${n} INSERT INTO venues (id, status, name, normalised_name, locality, country_code, latitude, longitude, website, is_fixture, created_at, updated_at) SELECT ${vid}, 'published', 'Fictional ' || i, 'fictional ' || i, 'Town', CASE i % 3 WHEN 0 THEN 'GB' WHEN 1 THEN 'US' ELSE 'FR' END, (i % 170) - 85.0, (i % 340) - 170.0, 'https://' || i || '.example.test/', 1, ${at}, ${at} FROM n`);
  await h.db.run(`${n} INSERT INTO publications (id, root_type, root_id, version, snapshot_json, snapshot_hash, published_by, published_at, is_fixture) SELECT ${pid}, 'venue', ${vid}, 1, json_object('id', ${vid}, 'fields', json('{}')), 'x' || i, 'test', ${at}, 1 FROM n`);
  await h.db.run(`${n} INSERT INTO published_heads (root_type, root_id, publication_id, updated_at) SELECT 'venue', ${vid}, ${pid}, ${at} FROM n`);
  await h.db.run(`${n} INSERT INTO external_ids (id, entity_type, entity_id, system, value, method, linked_by, linked_at) SELECT 'x' || i, 'venue', ${vid}, 'fictional', 'f' || i, 'auto', 'test', ${at} FROM n`);
  await h.db.run("ANALYZE");
  h.env.CORE_DB = counted(h.env.CORE_DB);
}, 60_000);
afterAll(() => h.stop());

const PAGES = {
  api: ["/v1/venues", "/v1/venues?country=GB", "/v1/venues?q=fictional 2999", "/v1/venues?near=10,10", `/v1/venues/${id}`, "/v1/export/venues", "/v1/export/venues?country=GB", "/v1/export/courses", "/v1/ids/fictional/f7", "/v1/changes?since=2026-11-03", "/v1/changes?since=2027-11-03", "/v1/courses", "/v1/equipment",
    "/foundry/api/v1/stats/", "/foundry/api/v1/sources/", "/foundry/api/v1/activity/", "/foundry/api/v1/courses/"],
  admin: ["me", "overview", "map", "integrations", "hooks", "tokens", "sources", "work", "places", "places?page=9", "places?country=GB", "places?q=fictional 2999", "places?q=2999 town", "places?q=fictionla 2999", "requests", "places/counts", "totals", "autopilot", "organised", "review", "audit"],
};

it("keeps every connection and everyday page well short of reading everything", async () => {
  const over: string[] = [];
  const check = async (name: string, init: object) => { const n = await cost(name, init); if (n > VENUES / 2) over.push(`${name} read ${n}`); };
  for (const p of PAGES.api) await check(p, { token: h.tokens.read_api });
  for (const p of PAGES.admin) await check(`/admin/api/${p}`, { as: ADMIN });
  await check("/v1/match", { ...post({ places: [{ ref: "a", name: "Fictional 7", latitude: 7, longitude: 7 }, { ref: "b", name: "Fictional 2999", country: "FR" }] }), token: h.tokens.read_api });
  expect(over).toEqual([]);
}, 60_000);

it("keeps the timers cheap when there's nothing to do", async () => {
  const db = new D1Adapter(h.env.CORE_DB);
  await noteCoverage(h.env); // once a day, and it does read everything
  for (const [name, run] of Object.entries({ autopilot: () => autopilotTurn(h.env, db), hooks: () => deliverDue(h.env, db), collect: () => collectDue(h.env, db), photos: () => findPhotos(db), coverage: () => noteCoverage(h.env) })) {
    read = 0; await run(); expect(read, name).toBeLessThan(200);
  }
});

it("still finds a venue by part of its name, its town, or a slip of the finger, and counts by country", async () => {
  const find = async (q: string) => (await h.json(`/admin/api/places?q=${encodeURIComponent(q)}`, { as: ADMIN })).body;
  expect(await find("ctional 29")).toMatchObject({ suggested: false, places: expect.arrayContaining([expect.objectContaining({ name: "Fictional 29" })]) });
  expect((await find("fictoinal 2999")).places[0]).toMatchObject({ name: "Fictional 2999" });
  expect((await find('"; DROP -')).places).toEqual([]);
  const all = (await h.json("/admin/api/places", { as: ADMIN })).body;
  expect(all.total).toBe(VENUES + 1); expect(all.countries.map((c: { n: number }) => c.n).reduce((a: number, b: number) => a + b)).toBe(VENUES + 1);
  await h.db.run("UPDATE venues SET country_code = 'IE', normalised_name = 'renamed links' WHERE id = ?", [id]);
  expect((await find("renamed")).places).toMatchObject([{ id }]);
  expect((await h.json("/admin/api/places?country=IE", { as: ADMIN })).body.total).toBe(1);
});

it("pages through what changed without missing or repeating any", async () => {
  const seen: string[] = []; let cursor = "";
  do { const r = await h.json(`/v1/changes?since=2026-11-01&cursor=${cursor}`, { token: h.tokens.read_api }); seen.push(...r.body.data.map((x: { id: string }) => x.id)); cursor = r.body.next_cursor; } while (cursor);
  expect(seen).toHaveLength(VENUES + 1); expect(new Set(seen).size).toBe(VENUES + 1);
}, 60_000);
