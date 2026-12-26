/** The AI's standing job, with a scripted model. Every place here is made up. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { D1Adapter } from "../src/lib/db.js";
import { canBelong, checkedKind, shortCourse, sortModels, organise, sortVenues } from "../src/services/organise.js";
import { setAutopilot } from "../src/services/autopilot.js";
import { harness, post, REVIEWER, VIEWER, type Harness } from "./helpers.js";

describe("the AI keeps things sorted", () => {
  let h: Harness, db: D1Adapter, prompts: string[], script: unknown[];
  const AI = { run: async (_m: string, o: { messages: { content: string }[] }) => { prompts.push(o.messages[0]!.content); const said = script.shift(); return { choices: [{ message: { content: typeof said === "string" ? said : JSON.stringify(said ?? {}) } }], usage: { prompt_tokens: 100, completion_tokens: 20 } }; } } as unknown as Ai;
  const place = (id: string, name: string, lat: number) => h.db.run("INSERT INTO venues (id, status, name, normalised_name, country_code, latitude, longitude, is_fixture, created_at, updated_at) VALUES (?1, 'published', ?2, lower(?2), 'GB', ?3, -1, 1, '2026-01-01', '2026-01-01')", [id, name, lat]);
  const rows = () => h.db.all<{ venue_id: string; kind: string; part_of: string | null }>("SELECT venue_id, kind, part_of FROM venue_sorts ORDER BY venue_id", []);
  beforeAll(async () => {
    h = await harness({ AI }); db = new D1Adapter(h.env.CORE_DB);
    // Off, so what the AI says stays a suggestion.
    await setAutopilot(db, "test", false);
    await place("v1", "Fictional Heath Golf Club", 51); await place("v2", "Fictional Heath Pro Shop", 51.001); await place("v3", "Imaginary Swings Simulator Lounge", 52); await place("v4", "Madeup Fairways", 53);
    await h.db.run("INSERT INTO publications (id, root_type, root_id, version, snapshot_json, snapshot_hash, published_by, published_at, is_fixture) SELECT 'p' || id, 'venue', id, 1, '{}', id, 'x', '2026-01-01', 1 FROM venues", []);
    await h.db.run("INSERT INTO published_heads (root_type, root_id, publication_id, updated_at) SELECT 'venue', id, 'p' || id, '2026-01-01' FROM venues", []);
  });
  beforeEach(() => { prompts = []; script = []; });
  afterAll(() => h.stop());

  it("says what each place is and what belongs to what, and never makes two places part of each other", async () => {
    script = [{ venues: [{ n: 1, kind: "course", part_of: "a" }, { n: 2, kind: "shop_or_lessons", part_of: "a" }, { n: 3, kind: "indoor", part_of: "b" }, { n: 4, kind: "castle" }, { n: 99, kind: "course" }] }];
    expect(await sortVenues(h.env, db)).toBe(4);
    expect(prompts[0]).toContain('2. "Fictional Heath Pro Shop", GB. Nearby: a) "Fictional Heath Golf Club"');
    expect(await rows()).toEqual([{ venue_id: "v1", kind: "course", part_of: null }, { venue_id: "v2", kind: "shop_or_lessons", part_of: "v1" }, { venue_id: "v3", kind: "indoor", part_of: null }]);
    expect(await sortVenues(h.env, db)).toBe(0); expect(prompts).toHaveLength(1);
  });

  it("overrules the AI when the name is plain, and won't back a guess", () => {
    expect(checkedKind("Fictional Park Golf Club", "shop_or_lessons")).toBe("course");
    expect(checkedKind("Invented Bottom Pitch & Putt", "mini_golf")).toBe("course");
    expect(checkedKind("Fictional Golf Club Games Room", "other")).toBe("other");
    for (const name of ["Golfclub Musterhausen e.V.", "Golf de Nullepart", "Club de Golf Imaginario", "架空カントリークラブ", "가상컨트리클럽", "가상CC", "虛構高爾夫球場", "สนามกอล์ฟสมมุติ", "Påhittade Golfklubb"]) expect(checkedKind(name, "other"), name).toBe("course");
    for (const name of ["架空ゴルフ練習場", "架空ゴルフ場 駐車場", "가상 스크린골프장", "虛構高爾夫球場停車場", "Sân tập golf Tưởng Tượng", "Putt Putt Golf Course", "Imaginary Park Golf Course Parking"]) expect(checkedKind(name, "other"), name).toBe("other");
    expect(checkedKind("Imaginary Golf Centre", "range")).toBe("unsure");
    expect(checkedKind("Imaginary Golf Centre and Driving Range", "range")).toBe("range");
    expect(checkedKind("Eclipse Imaginary Golf", "indoor")).toBe("unsure");
  });

  it("tells a pitch and putt or par 3 from a full course", () => {
    for (const name of ["Invented Bottom Pitch & Putt", "Pitch N Putt Nowhere", "Madeup Par-3 Golf Course", "Fictional Par Three", "架空ショートコース"]) expect(shortCourse(name), name).toBe(true);
    for (const name of ["Fictional Heath Golf Club", "Fictional Golf and Pitch and Putt Course", "Madeup Par 30 Golf Course", "Putt Putt Golf", "Short Imaginary Golf Course"]) expect(shortCourse(name), name).toBe(false);
  });

  it("only lets a place belong to a course, and a course only to one that shares its name", () => {
    const club = (name: string) => ({ name, kind: "course" as const });
    expect(canBelong(club("Fictional Town Golf Club"), { name: "H B Golf Management Ltd." })).toBe(false);
    expect(canBelong(club("Fictional Town Golf Club"), { name: "Invented Heights Golf Course" })).toBe(false);
    expect(canBelong(club("Fictional Heath Short Course"), { name: "Fictional Heath Golf Club" })).toBe(true);
    expect(canBelong({ name: "A Coach Golf", kind: "shop_or_lessons" }, { name: "Fictional Heath Golf Club" })).toBe(true);
    expect(canBelong({ name: "Invented Golf Centre", kind: "unsure" }, { name: "Fictional Heath Golf Club" })).toBe(false);
  });

  it("only suggests: the API says nothing until a person accepts", async () => {
    const kinds = async (q = "") => (await h.json(`/v1/venues${q}`, { token: h.tokens.read_api })).body.data.map((v: { id: string; kind: string | null; part_of: string | null }) => [v.id, v.kind, v.part_of]);
    expect(await kinds()).toEqual([["v1", null, null], ["v2", null, null], ["v3", null, null], ["v4", null, null]]);
    expect((await h.json("/admin/api/organised/shop_or_lessons/accept", { ...post({}), as: VIEWER })).status).toBe(403);
    expect((await h.json("/admin/api/organised/shop_or_lessons/accept", { ...post({}), as: REVIEWER })).body).toEqual({ accepted: 1 });
    await h.json("/admin/api/venues/v4/kind", { ...post({ kind: "range" }), as: REVIEWER });
    expect(await kinds()).toEqual([["v1", null, null], ["v2", "shop_or_lessons", "v1"], ["v3", null, null], ["v4", "range", null]]);
    expect(await kinds("?kind=range")).toEqual([["v4", "range", null]]);
    expect((await h.json("/v1/venues?kind=castle", { token: h.tokens.read_api })).status).toBe(400);
    expect((await h.json("/admin/api/organised/shop_or_lessons", { as: VIEWER })).body.venues).toMatchObject([{ id: "v2", part_of_name: "Fictional Heath Golf Club" }]);
  });

  it("tries a bad batch twice, then moves on", async () => {
    await place("v5", "Nowhere Fairways", 54);
    script = ["not json", "still not json"];
    await expect(sortVenues(h.env, db)).rejects.toThrow(); await expect(sortVenues(h.env, db)).rejects.toThrow();
    expect(await sortVenues(h.env, db)).toBe(0);
  });

  it("sums up each note once, and drops a summary with a made-up figure", async () => {
    await h.env.BRAIN_DB!.batch([
      h.env.BRAIN_DB!.prepare("INSERT INTO shelves VALUES ('s', 'Shelf', '', '2026-01-01')"),
      h.env.BRAIN_DB!.prepare("INSERT INTO notes (id, shelf, kind, title, date, body, hash, updated_at) VALUES ('s:1', 's', 'meeting', 'Fictional catch up', '2026-02-02', 'We chose 14 clubs.', 'a', '2026-02-02'), ('s:2', 's', 'wiki', 'Imaginary page', '2026-01-01', 'Costs nothing.', 'b', '2026-01-01')"),
    ]);
    script = [{ summary: "They chose 14 clubs.", topics: ["planning", "gossip"] }, { summary: "It costs 500 pounds.", topics: ["costs and contracts"] }];
    await organise(h.env, db); await organise(h.env, db); await organise(h.env, db);
    expect(prompts).toHaveLength(2);
    expect((await h.json("/admin/api/notes/s:1", { as: VIEWER })).body).toMatchObject({ summary: "They chose 14 clubs.", topics: '["planning"]' });
    expect((await h.json("/admin/api/notes/s:2", { as: VIEWER })).body.summary).toBeNull();
    expect((await h.json("/admin/api/notes?topic=planning", { as: VIEWER })).body.hits).toMatchObject([{ id: "s:1" }]);
    expect((await h.json("/admin/api/organised", { as: VIEWER })).body).toMatchObject({ connected: true, venues: { total: 5, sorted: 4 }, notes: { n: 2, done: 2 }, topics: [{ topic: "costs and contracts", n: 1 }, { topic: "planning", n: 1 }] });
  });

  it("puts club models in their range, using only words from the name", async () => {
    for (const [id, name] of [["m1", "Testmaker Max Driver"], ["m2", "Testmaker Max Irons"], ["m3", "Plain Putter"]]) await h.db.run("INSERT INTO equipment_models (id, natural_key, brand, name, category, created_at, updated_at) VALUES (?1, ?1, 'Fictional Forge', ?2, 'driver', '2026-01-01', '2026-01-01')", [id!, name!]);
    // In order of name: the putter, the driver, then the irons.
    script = [{ models: [{ n: 1, range: "" }, { n: 2, range: "Testmaker Max" }, { n: 3, range: "Invented" }] }];
    await sortModels(h.env, db);
    expect(await h.db.all("SELECT model_id, family FROM model_sorts ORDER BY 1", [])).toEqual([{ model_id: "m1", family: "Testmaker Max" }, { model_id: "m2", family: null }, { model_id: "m3", family: null }]);
    expect((await h.json("/admin/api/equipment", { as: VIEWER })).body.equipment.find((m: any) => m.id === "m1").family).toBe("Testmaker Max");
    expect(await sortModels(h.env, db)).toBe(0);
  });

  it("leaves a third of the day's allowance for everything else", async () => {
    await place("v6", "Late Arrival Golf Club", 55);
    await organise({ ...h.env, AI_DAILY_NEURONS: "3" }, db);
    expect(prompts).toEqual([]);
  });

  it("takes its own word for it straight away when Autopilot is on, except where a course would be hidden", async () => {
    await setAutopilot(db, "test", true);
    await h.db.run("DELETE FROM usage_daily", []);
    await place("v91", "Fictional Heath Golf Course", 50.9965); await place("v92", "Imaginary Driving Range", 60); await place("v93", "Who Knows", 61);
    script = [{ venues: [{ n: 1, kind: "course", part_of: "a" }, { n: 2, kind: "range" }, { n: 3, kind: "unsure" }] }];
    await sortVenues(h.env, db);
    // A plain club name with nothing beside it isn't worth asking about.
    expect(prompts[0]).not.toContain("Late Arrival");
    expect(await h.db.first("SELECT kind, accepted_by FROM venue_sorts WHERE venue_id = 'v6'", [])).toEqual({ kind: "course", accepted_by: "autopilot" });
    expect(await h.db.all("SELECT venue_id AS id, kind, part_of IS NOT NULL AS part, accepted_by AS by FROM venue_sorts WHERE venue_id >= 'v91' ORDER BY 1", [])).toEqual([{ id: "v91", kind: "course", part: 1, by: null }, { id: "v92", kind: "range", part: 0, by: "autopilot" }, { id: "v93", kind: "unsure", part: 0, by: null }]);
    await setAutopilot(db, "test", false);
  });
});
