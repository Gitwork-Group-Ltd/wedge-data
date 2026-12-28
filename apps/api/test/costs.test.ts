/** What each call reads. The free plan stops the whole hub at five million rows a day, so no call may read everything. */
import { afterAll, beforeAll, expect, it } from "vitest";
import worker from "../src/index.js";
import { D1Adapter } from "../src/lib/db.js";
import { noteSpent, room, STOP, usedToday } from "../src/lib/tally.js";
import { notForAi } from "../src/services/ask.js";
import { readerTurn } from "../src/services/reader.js";
import { autopilotTurn } from "../src/services/autopilot.js";
import { mergeTwins } from "../src/services/twins.js";
import { noteCoverage } from "../src/services/coverage.js";
import { deliverDue } from "../src/services/hooks.js";
import { collectDue } from "../src/services/integrations.js";
import { linkCards, linkMaps } from "../src/services/link.js";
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
  const vid = "printf('01a00000-0000-7000-8000-%012d', i)", pid = "(SELECT substr(h, 1, 8) || '-' || substr(h, 9, 4) || printf('-7000-9000-%012d', i) FROM (SELECT printf('%012x', (strftime('%s', '2026-11-01') + i * 60) * 1000) AS h))", at = "strftime('%Y-%m-%dT%H:%M:%fZ', '2026-11-01', '+' || i || ' minutes')";
  await h.db.run(`${n} INSERT INTO venues (id, status, name, normalised_name, locality, country_code, latitude, longitude, website, is_fixture, created_at, updated_at) SELECT ${vid}, 'published', 'Fictional ' || i, 'fictional ' || i, 'Town', CASE i % 3 WHEN 0 THEN 'GB' WHEN 1 THEN 'US' ELSE 'FR' END, ((i * 37) % 1700) / 10.0 - 85, ((i * 91) % 3590) / 10.0 - 179, 'https://' || i || '.example.test/', 1, ${at}, ${at} FROM n`);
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
  admin: ["me", "overview", "map", "integrations", "hooks", "tokens", "sources", "work", "places", "places?page=9", "places?country=GB", "places?q=fictional 2999", "places?q=2999 town", "places?q=fictionla 2999", "requests", "places/counts", "totals", "autopilot", "organised", "jobs", "review", "audit"],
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
  read = 0; await mergeTwins(h.env, db, "test"); expect(read, "second listings").toBeLessThan(VENUES * 1.1); // the same: one pass over the venues
  for (const [name, run] of Object.entries({ autopilot: () => autopilotTurn(h.env, db), hooks: () => deliverDue(h.env, db), collect: () => collectDue(h.env, db), photos: () => findPhotos(db), coverage: () => noteCoverage(h.env) })) {
    read = 0; await run(); expect(read, name).toBeLessThan(200);
  }
});

it("keeps the reader and Autopilot cheap in a busy hub with things nobody can publish", async () => {
  const n = (max: number) => `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${max})`, at = "'2026-11-01T00:00:00.000Z'";
  await h.db.batch([
    { sql: `${n(4000)} INSERT INTO course_requests (id, requested_name, normalised_name, demand_count, found, looked_at, ai_at, created_at, updated_at) SELECT 'q' || i, 'Zebra ' || i, 'zebra ' || i, i, 'maybe', ${at}, ${at}, ${at}, ${at} FROM n` },
    { sql: `INSERT INTO sources (id, name, kind, licence, terms_url, date_checked, attribution, can_store, can_redistribute, can_use_with_ai, share_alike, review_status, created_by, created_at, updated_at) VALUES ('blocked', 'Fictional blocked', 'fixture', 'None', 'https://example.test/', '2026-11-01', 'Fictional', 1, 0, 0, 0, 'approved', 'test', ${at}, ${at})` },
    { sql: `INSERT INTO source_records (id, source_id, fetched_at, content_hash, idempotency_key, created_by, created_at, is_fixture) VALUES ('rec', 'blocked', ${at}, 'x', 'rec', 'test', ${at}, 1)` },
    { sql: `${n(2000)} INSERT INTO proposals (id, root_type, root_id, title, state, created_by, created_via, idempotency_key, created_at, submitted_at, is_fixture) SELECT 'p' || i, 'venue', 'v' || i, 'Fictional', 'needs_review', 'test', 'agent', 'p' || i, ${at}, ${at}, 1 FROM n` },
    { sql: `${n(2000)} INSERT INTO claims (id, proposal_id, entity_type, entity_id, field, value_json, source_record_id, observed_at, status, created_at) SELECT 'c' || i, 'p' || i, 'venue', 'v' || i, 'name', '"x"', 'rec', ${at}, 'pending', ${at} FROM n` },
    { sql: `${n(VENUES)} INSERT INTO venue_sorts (venue_id, kind, sorted_at, accepted_by, accepted_at) SELECT printf('01a00000-0000-7000-8000-%012d', i), 'course', ${at}, 'test', ${at} FROM n WHERE i > 5` },
  ]);
  const env = { ...h.env, AI: { run: async () => ({ response: { answers: [], venues: [1, 2, 3, 4, 5].map((n) => ({ n, kind: "course", part_of: "" })) }, usage: { prompt_tokens: 1, completion_tokens: 1 } }) } } as unknown as typeof h.env;
  const db = new D1Adapter(env.CORE_DB);
  await readerTurn(env, db, true); await autopilotTurn(env, db); // the first look reads what's waiting, then it rests
  let total = 0;
  for (let i = 0; i < 6; i++) { await h.db.run("UPDATE course_requests SET ai_at = NULL WHERE id = ?", [`q${i + 1}`]); read = 0; await readerTurn(env, db, i % 3 === 0); await autopilotTurn(env, db); total += read; }
  // 720 of the reader's turns and 96 of Autopilot's have to fit in a day.
  expect(total / 6).toBeLessThan(1000);
  read = 0; await notForAi(db, Array.from({ length: 20 }, (_, i) => `01a00000-0000-7000-8000-${String(i + 1).padStart(12, "0")}`)); expect(read).toBeLessThan(200);
}, 60_000);

it("stops the timers before the day's allowance is gone, and leaves the rest for people", async () => {
  const db = new D1Adapter(h.env.CORE_DB), day = new Date().toISOString().slice(0, 10);
  await noteSpent(db, true); await h.db.run("UPDATE usage_daily SET amount = 1000 WHERE metric LIKE 'd1%'"); const before = await usedToday(db); expect(before.reads).toBeGreaterThan(0);
  await h.json("/admin/api/places", { as: ADMIN }); await noteSpent(db, true); expect((await usedToday(db)).reads).toBeGreaterThan(before.reads);
  expect(await room(db)).toBe(true);
  const run = async () => {
    const jobs: Promise<unknown>[] = [], n = async () => (await h.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log"))!.n, was = await n();
    await h.db.run("INSERT INTO course_requests (id, requested_name, normalised_name, found, ai_venue_id, created_at, updated_at) VALUES (?1, 'x', 'x', 'maybe', ?2, ?1, ?1)", [`r${was}${Math.random()}`, id]);
    await worker.scheduled({ cron: "7,22,37,52 * * * *", scheduledTime: Date.now() } as ScheduledController, h.env, { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as unknown as ExecutionContext);
    await Promise.all(jobs); return (await n()) - was;
  };
  expect(await run()).toBeGreaterThan(0);
  for (const [metric, stop] of [["d1_reads", STOP.reads], ["d1_writes", STOP.writes]] as const) {
    await h.db.run("INSERT INTO usage_daily (day, metric, amount) VALUES (?1, ?2, ?3) ON CONFLICT(day, metric) DO UPDATE SET amount = ?3", [day, metric, stop]);
    expect(await room(db)).toBe(false);
    expect(await run()).toBe(0);
    expect((await h.json("/admin/api/me", { as: ADMIN })).status).toBe(200);
    await h.db.run("DELETE FROM usage_daily WHERE metric = ?", [metric]);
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

it("gives new venues their maps and cards without reading the ones nobody has", async () => {
  const at = "'2026-11-01'", n = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000)";
  await h.db.run(`INSERT INTO sources (id, name, kind, licence, terms_url, date_checked, attribution, can_store, can_redistribute, can_use_with_ai, share_alike, review_status, created_by, created_at, updated_at) SELECT k, k, 'osm', 'None', 'https://example.test/', ${at}, 'Fictional', 1, 0, 0, 0, 'approved', 'test', ${at}, ${at} FROM (SELECT 'Fictional map' AS k UNION SELECT 'yardage-hub')`);
  const osm = new D1Adapter(h.env.OSM_DB);
  await osm.run(`${n} INSERT INTO osm_courses (id, name, latitude, longitude, grade, holes, holes_par, holes_si, greens, tees, holes_json, shapes_json, data_date) SELECT 'way/' || i, 'Fictional Heath ' || i, i * 0.05 - 75, i * 0.1 - 150, 'A', 18, 18, 0, 18, 18, '[]', '{}', ${at} FROM n`);
  await osm.run(`${n} INSERT INTO open_cards SELECT 'c' || i, NULL, NULL, 'Fictional Heath ' || i, NULL, i * 0.05 - 75, i * 0.1 - 150, 9, 36, '{}', ${at} FROM n`);
  const env = { ...h.env, OSM_DB: counted(h.env.OSM_DB) }, venues = [100, 200].map((i) => ({ id: `new${i}`, name: `Fictional Heath ${i}`, lat: i * 0.05 - 75, lon: i * 0.1 - 150 }));
  read = 0; expect(await linkMaps(env, venues)).toBe(2); expect(read, "maps").toBeLessThan(100);
  read = 0; expect(await linkCards(env, venues)).toBe(2); expect(read, "cards").toBeLessThan(100);
});
