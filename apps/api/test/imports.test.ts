import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { D1Adapter } from "../src/lib/db.js";
import worker from "../src/index.js";
import { STOP } from "../src/lib/tally.js";
import { autopilotTurn, venuesWaiting } from "../src/services/autopilot.js";
import { ADMIN, fixtureSource, harness, post, put, REVIEWER, VIEWER, type Harness } from "./helpers.js";

// Every venue here is made up, in the sea off West Africa.
const row = (value: string, name: string, latitude: number, more: object = {}) => ({ id: { system: "madeup", value }, values: { name, country_code: "GB", latitude, longitude: 0.5, locality: "Testham", ...more } });

describe("bulk venue import", () => {
  let h: Harness;
  let sourceId: string;
  const send = async (hash: string, parts: object[][], source = sourceId, as = REVIEWER) => {
    const b = await h.json("/admin/api/imports", { ...post({ source_id: source, title: `File ${hash}`, fetched_at: "2026-12-20T00:00:00Z", file_hash: hash, parts: parts.length }), as });
    if (b.status !== 201) return b;
    for (const [i, rows] of parts.entries()) {
      const r = await h.json(`/admin/api/imports/${b.body.id}/parts/${i + 1}`, { ...put({ rows }), as });
      if (r.status !== 200) return r;
    }
    return b;
  };
  const publish = (id: string, as = REVIEWER) => h.json(`/admin/api/imports/${id}/publish`, { ...post({}), as });
  const search = async (q: string) => (await h.json(`/admin/api/places?q=${encodeURIComponent(q)}`, { as: VIEWER })).body;

  beforeAll(async () => { h = await harness(); });
  afterAll(() => h.stop());

  it("adds the file's sources as unreviewed, once, and refuses the data until one is approved", async () => {
    const first = await h.json("/admin/api/sources/propose", { ...post({ sources: [fixtureSource] }), as: ADMIN });
    const again = await h.json("/admin/api/sources/propose", { ...post({ sources: [fixtureSource] }), as: ADMIN });
    expect(first.body.sources[0].review_status).toBe("unreviewed");
    expect(again.body.sources[0].id).toBe(first.body.sources[0].id);
    sourceId = first.body.sources[0].id;
    expect((await send("a", [[row("1", "Fictional Heath Golf Club", 1)]])).status).toBe(403);
    expect((await h.json("/admin/api/sources/propose", { ...post({ sources: [fixtureSource] }), as: REVIEWER })).status).toBe(403);
    await h.json(`/admin/api/sources/${sourceId}/review`, { ...post({ status: "approved" }), as: ADMIN });
  });

  it("serves nothing until a person publishes, then serves it all with its source", async () => {
    const b = await send("b", [[row("1", "Fictional Heath Golf Club", 1), row("2", "Imaginary Downs", 2, { postcode: "TE1 1ST" })], [row("3", "Saint Fiction Links", 3)]]);
    expect((await h.json("/v1/venues", { token: h.tokens.read_api })).body.data).toEqual([]);
    expect((await publish(b.body.id, VIEWER)).status).toBe(403);
    expect((await publish(b.body.id)).body).toMatchObject({ state: "publishing", published: 2 });
    expect((await publish(b.body.id)).body).toMatchObject({ state: "done", published: 3, held: 0 });
    expect((await publish(b.body.id)).status).toBe(409);
    const list = (await h.json("/v1/venues", { token: h.tokens.read_api })).body.data;
    expect(list).toHaveLength(3);
    const one = (await h.json(`/v1/venues/${list.find((v: any) => v.name === "Imaginary Downs").id}`, { token: h.tokens.read_api })).body;
    expect(one.values.postcode).toBe("TE1 1ST");
    expect(one.provenance.name).toMatchObject({ source_id: sourceId, observed_at: "2026-12-20T00:00:00Z" });
    expect(one.provenance.name.approved_by).toBeUndefined();
    expect(one.attribution[0].attribution).toBe(fixtureSource.attribution);
  });

  it("sends the same file once, and skips venues it already has", async () => {
    const same = await h.json("/admin/api/imports", { ...post({ source_id: sourceId, title: "x", fetched_at: "2026-12-20", file_hash: "b", parts: 2 }), as: REVIEWER });
    expect(same.body).toMatchObject({ created: false, state: "done" });
    const b = await send("c", [[row("1", "Fictional Heath Golf Club", 1), row("4", "Pretend Park", 4)]]);
    expect((await publish(b.body.id)).body).toMatchObject({ published: 1, linked: 0, held: 0 });
  });

  it("links a clear match from another list and holds a doubtful one for a person", async () => {
    const other = (r: any) => ({ ...r, id: { system: "elsewhere", value: r.id.value } });
    const b = await send("d", [[other(row("z1", "Fictional Heath", 1.003, { locality: "Test Ham Green", holes_total: 27, opened_year: 1901, designer: "A Made-up Architect" })), other(row("z2", "Somewhere Else", 2.002)), other(row("z3", "Brand New Links", 9))]]);
    expect((await publish(b.body.id)).body).toMatchObject({ published: 1, linked: 1, changed: 1, held: 1, state: "done" });
    const detail = (await h.json(`/admin/api/imports/${b.body.id}`, { as: VIEWER })).body;
    expect(detail.held[0].like.name).toBe("Imaginary Downs");
    expect(detail.import).toMatchObject({ source_name: fixtureSource.name, licence: fixtureSource.licence });
    expect((await search("Fictional Heath")).total).toBe(1);
    // The match fills what was missing and leaves what was there.
    const id = (await search("Fictional Heath")).places[0].id;
    const live = (await h.json(`/v1/venues/${id}`, { token: h.tokens.read_api })).body;
    expect(live).toMatchObject({ version: 2, values: { name: "Fictional Heath Golf Club", locality: "Testham", holes_total: 27, opened_year: 1901, designer: "A Made-up Architect" } });
  });

  it("passes over other sports with golf in the name", async () => {
    const b = await send("sports", [[row("s1", "Imaginary Disc Golf Course", 41), row("s2", "Imaginary Golf and Footgolf", 42)]]);
    expect((await publish(b.body.id)).body).toMatchObject({ state: "done", published: 1, held: 0 });
  });
  it("doesn't add a venue from a list that can only add to ones we have", async () => {
    const b = await send("known", [[{ ...row("k1", "Unheard Of Golf Club", 30), id: { system: "volunteers", value: "k1" }, only_known: true }, { ...row("k2", "Pretend Park", 4, { designer: "Nobody Real" }), id: { system: "volunteers", value: "k2" }, only_known: true }]]);
    expect((await publish(b.body.id)).body).toMatchObject({ published: 0, linked: 1, changed: 1, held: 0, state: "done" });
    expect((await search("Unheard Of")).total).toBe(0);
  });

  it("keeps names in other alphabets apart", async () => {
    const jp = (v: string, name: string, lat: number) => ({ ...row(v, name, lat), id: { system: "faraway", value: v } });
    const b = await send("jp", [[jp("j1", "架空カントリークラブ", 11), jp("j2", "想像ゴルフ倶楽部", 11.03)]]);
    expect((await publish(b.body.id)).body).toMatchObject({ published: 2, linked: 0, held: 0 });
    expect((await search("架空")).places.map((p: any) => p.name)).toEqual(["架空カントリークラブ"]);
  });

  it("finds a club by its name in English when its own is in another alphabet", async () => {
    const b = await send("english", [[row("30", "作文カントリー倶楽部", 30, { country_code: "JP", english_name: "Sakubun Country Club" })]]);
    await publish(b.body.id);
    for (const q of ["sakubun", "作文カントリー"]) expect((await search(q)).places.map((p: any) => [p.name, p.english_name])).toEqual([["作文カントリー倶楽部", "Sakubun Country Club"]]);
    const listed = (await h.json("/v1/venues?q=sakubun", { token: h.tokens.read_api })).body.data;
    expect(listed).toMatchObject([{ name: "作文カントリー倶楽部", english_name: "Sakubun Country Club" }]);
    const match = await h.json("/v1/match", { ...post({ places: [{ name: "Sakubun CC", latitude: 30, longitude: 0.5 }] }), token: h.tokens.read_api });
    expect(match.body.data[0]).toMatchObject({ verdict: "same", venue_id: listed[0].id });
    expect((await h.json(`/v1/venues/${listed[0].id}/about`, { token: h.tokens.read_api })).body.text).toContain("Sakubun Country Club is");
  });

  it("refuses bad rows, too many rows and a missing part", async () => {
    expect((await send("e", [[row("1", "Bad", 91)]])).body.error.message).toMatch(/latitude/);
    expect((await send("f", [[{ ...row("1", "Bad", 1), values: { name: "Only a name" } }]])).body.error.message).toMatch(/country_code/);
    expect((await send("g", [[row("1", "Bad", 1, { owner: "A Person" })]])).body.error.message).toMatch(/isn't a venue field/);
    expect((await send("h", [Array.from({ length: 41 }, (_, i) => row(`n${i}`, `N ${i}`, 5))])).status).toBe(400);
    const b = await h.json("/admin/api/imports", { ...post({ source_id: sourceId, title: "gap", fetched_at: "2026-12-20", file_hash: "i", parts: 2 }), as: REVIEWER });
    expect((await h.json(`/admin/api/imports/${b.body.id}/parts/2`, { ...put({ rows: [row("q", "Q", 6)] }), as: REVIEWER })).status).toBe(409);
    expect((await publish(b.body.id)).status).toBe(409);
  });

  it("puts a list of facts first, and looks at it again once the venues it was about are here", async () => {
    const env2 = { ...h.env, VENUES_A_DAY: "1000" }, db = new D1Adapter(h.env.CORE_DB);
    const facts = { ...row("f1", "Unlikely Sands Golf Club", 21, { holes_total: 18 }), id: { system: "madeup_facts", value: "f1" }, only_known: true };
    const late = await send("later", [[row("L1", "Unlikely Sands Golf Club", 21)]]), first = await send("facts", [[facts]]);
    await db.run("UPDATE import_batches SET go_first = 1 WHERE id = ?", [first.body.id]);
    // Two parts a turn, so the first turn does both lists of facts and leaves the venues for the next.
    const more = await send("facts2", [[{ ...facts, id: { system: "madeup_facts", value: "f2" }, values: { ...facts.values, name: "Nowhere Dunes Golf Club", latitude: 40 } }]]);
    await db.run("UPDATE import_batches SET go_first = 1 WHERE id = ?", [more.body.id]);
    const done = async () => (await db.all<{ id: string }>("SELECT id FROM import_batches WHERE state = 'done' AND id IN (?, ?, ?)", [first.body.id, more.body.id, late.body.id])).map((b) => b.id).sort();
    await autopilotTurn(env2, db); expect(await done()).toEqual([first.body.id, more.body.id].sort());
    for (let n = 0; n < 6; n++) await autopilotTurn(env2, db);
    expect(await db.first("SELECT holes_total, (SELECT go_first FROM import_batches WHERE id = ?) AS go_first FROM venues WHERE name = 'Unlikely Sands Golf Club'", [first.body.id])).toEqual({ holes_total: 18, go_first: 0 });
  });

  it("publishes new venues every minute before anything is read, until the day's share is used", async () => {
    const db = new D1Adapter(h.env.CORE_DB);
    const tick = async (cron: string, minute: number) => {
      const jobs: Promise<unknown>[] = [];
      await worker.scheduled({ cron, scheduledTime: Date.UTC(2026, 11, 28, 1, minute) } as ScheduledController, h.env, { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as unknown as ExecutionContext);
      await Promise.all(jobs);
    };
    const runs = async () => Object.fromEntries((await db.all<{ job: string; runs: number }>("SELECT job, runs FROM job_days")).map((r) => [r.job, r.runs]));
    await tick("* * * * *", 1); // the day's scores
    await db.run("DELETE FROM job_days");
    const list = await send("minute", [[row("m1", "Every Minute Links", 31)], [row("m2", "Another Minute Links", 32)], [row("m3", "Last Minute Links", 33)]]);
    const left = async () => (await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM import_parts WHERE batch_id = ? AND done = 0", [list.body.id]))!.n;
    // Once today is full it's noted, so asking every minute doesn't count them all again. A higher limit makes room.
    expect(await venuesWaiting({ ...h.env, VENUES_A_DAY: "1" }, db)).toBe(false);
    expect(await db.first("SELECT json_extract(json, '$.most') AS most FROM kept_answers WHERE k = 'venues_full'")).toEqual({ most: 1 });
    expect(await venuesWaiting(h.env, db)).toBe(true);
    await tick("* * * * *", 2); expect(await left()).toBe(2); expect(await runs()).toEqual({ autopilot: 1 });
    await tick("1-59/3 * * * *", 4); expect(await left()).toBe(2); expect(await runs()).toEqual({ autopilot: 1 });
    await tick("* * * * *", 7); expect(await left()).toBe(2); expect(await runs()).toEqual({ autopilot: 1, reader: 1 }); // the other timer publishes in this minute
    // A list that only adds facts doesn't hold reading up.
    await db.run("UPDATE import_batches SET go_first = 1 WHERE id = ?", [list.body.id]);
    await tick("* * * * *", 8); expect(await left()).toBe(2); expect(await runs()).toEqual({ autopilot: 1, reader: 2 });
    await db.run("UPDATE import_batches SET go_first = 2 WHERE id = ?", [list.body.id]);
    await db.run("INSERT INTO usage_daily (day, metric, amount) VALUES (?, 'd1_writes', ?) ON CONFLICT(day, metric) DO UPDATE SET amount = excluded.amount", [new Date().toISOString().slice(0, 10), STOP.publishing]);
    await tick("* * * * *", 9); expect(await left()).toBe(2); expect(await runs()).toEqual({ autopilot: 1, reader: 3 });
    await db.run("DELETE FROM usage_daily");
    await tick("* * * * *", 10); await tick("* * * * *", 11); expect(await left()).toBe(0);
    await tick("* * * * *", 12); expect(await runs()).toEqual({ autopilot: 3, reader: 4 });
  });

  it("rejects a list without publishing any of it", async () => {
    const b = await send("j", [[row("r1", "Rejected Greens", 7)]]);
    expect((await h.json(`/admin/api/imports/${b.body.id}/reject`, { ...post({ note: "Not golf" }), as: REVIEWER })).status).toBe(200);
    expect((await publish(b.body.id)).status).toBe(409);
    expect((await search("Rejected Greens")).total).toBe(0);
  });

  it("finds venues by any word, by town, and through typing mistakes", async () => {
    expect((await search("heath fictional")).places.map((p: any) => p.name)).toEqual(["Fictional Heath Golf Club"]);
    expect((await search("testham downs")).places.map((p: any) => p.name)).toEqual(["Imaginary Downs"]);
    const typo = await search("Imagnary Dwons");
    expect(typo.suggested).toBe(true);
    expect(typo.places[0].name).toBe("Imaginary Downs");
    expect((await search("zzzzzz")).places).toEqual([]);
    expect((await h.json("/admin/api/places?country=FR", { as: VIEWER })).body.total).toBe(0);
  });

  it("stops publishing if the source loses its approval part way", async () => {
    const b = await send("k", [[row("s1", "First Half", 11)], [row("s2", "Second Half", 12)]]);
    await publish(b.body.id);
    await h.json(`/admin/api/sources/${sourceId}/review`, { ...post({ status: "rejected" }), as: ADMIN });
    expect((await publish(b.body.id)).status).toBe(403);
    expect((await search("Second Half")).places.map((p: any) => p.name)).not.toContain("Second Half");
  });
});

describe("scoring", () => {
  let h: Harness;
  beforeAll(async () => { h = await harness(); });
  afterAll(() => h.stop());
  const holes = Array.from({ length: 18 }, (_, i) => ({ number: i + 1, par: 4, stroke_index: i + 1, gross: 5 }));
  it("scores a round, and explains a bad request", async () => {
    const ask = (body: object, token = h.tokens.read_api) => h.json("/v1/scoring", { ...post(body), token });
    const good = { handicap_index: 18, course_rating: 72, slope_rating: 113, holes };
    expect((await ask(good)).body).toMatchObject({ course_handicap: 18, playing_handicap: 18, net: 72, points: 36 });
    expect((await ask({ ...good, slope_rating: 1 })).status).toBe(400);
    expect((await ask({ ...good, holes: holes.slice(0, 5) })).status).toBe(400);
    expect((await ask(good, "nope")).status).toBe(401);
  });
});
