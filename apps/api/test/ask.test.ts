/** Questions answered by the model, from lookups only. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { unsupported } from "../src/services/ask.js";
import { harness, post, seedVenue, VIEWER, type Harness } from "./helpers.js";

describe("asking the hub", () => {
  let h: Harness, ids: Awaited<ReturnType<typeof seedVenue>>, prompts: string[], script: object[];
  const AI = { run: async (_m: string, o: { messages: { content: string }[] }) => { prompts.push(o.messages[0]!.content); return { choices: [{ message: { content: JSON.stringify(script.shift() ?? { next: "answer", answer: "The hub doesn't have that." }) } }], usage: { prompt_tokens: 100, completion_tokens: 20 } }; } };
  const ask = (question: string, more = {}) => h.json("/admin/api/ask", { ...post({ question, ...more }), as: VIEWER });
  beforeAll(async () => { h = await harness({ AI: AI as unknown as Ai }); ids = await seedVenue(h); });
  beforeEach(() => { prompts = []; script = []; });
  afterAll(() => h.stop());

  it("looks things up, answers, and links only to what it really found", async () => {
    script = [
      { next: "look_up", lookup: "search_venues", arguments: { query: "fictional links", nonsense: 1 } },
      { next: "look_up", lookup: "get_venue", arguments: { id: ids.venueId } },
      { next: "answer", answer: "Fictional Links Golf Club is in Great Britain and has 72 holes.", used: [ids.venueId, "made-up"] },
    ];
    const r = await ask("Where is Fictional Links?");
    expect(r.body).toEqual({ answer: "Fictional Links Golf Club is in Great Britain and has 72 holes.", from: [{ kind: "venues", id: ids.venueId, name: "Fictional Links Golf Club" }], looked_up: ['search_venues {"query":"fictional links"}', `get_venue {"id":"${ids.venueId}"}`], unsupported: ["72"] });
    expect(prompts[2]).toContain("Fictional Links Golf Club"); expect(prompts[2]).not.toContain("claim_id");
  });

  it("stops after five lookups, and doesn't run the same one twice", async () => {
    script = Array.from({ length: 9 }, () => ({ next: "look_up", lookup: "search_courses", arguments: { query: "x" }, answer: "Nothing found." }));
    const r = await ask("Anything?");
    expect(prompts).toHaveLength(6); expect(r.body.looked_up).toHaveLength(5);
    expect(prompts[2]).toContain("The same as last time"); expect(prompts[5]).toContain("no lookups left");
  });

  it("never shows the model a record whose source doesn't allow AI", async () => {
    await h.db.run("UPDATE sources SET can_use_with_ai = 0 WHERE id = ?", [ids.sourceId]);
    script = [{ next: "look_up", lookup: "search_venues", arguments: { query: "fictional" } }, { next: "look_up", lookup: "get_venue", arguments: { id: ids.venueId } }];
    const r = await ask("Tell me about it");
    expect(prompts.join()).not.toContain("Fictional Links"); expect(prompts[2]).toContain("doesn't allow use with AI"); expect(r.body.from).toEqual([]);
    await h.db.run("UPDATE sources SET can_use_with_ai = 1 WHERE id = ?", [ids.sourceId]);
  });

  it("keeps notes from keys that aren't allowed them", async () => {
    await h.json("/v1/ask", { ...post({ question: "What did we decide?" }), token: h.tokens.read_api });
    expect(prompts[0]).not.toContain("search_notes");
    await ask("And now?", { before: [{ question: "What did we decide?", answer: "Nothing." }] });
    expect(prompts[1]).toContain("search_notes"); expect(prompts[1]).toContain("Earlier question: What did we decide?");
    expect((await h.json("/v1/ask", post({ question: "Hello" }))).status).toBe(401);
    expect((await h.json("/v1/ask", { ...post({ question: "Hello" }), token: h.tokens.pipeline })).status).toBe(403);
    expect((await ask("")).status).toBe(400); expect((await ask("x".repeat(501))).status).toBe(400);
  });

  it("says so when the day's allowance is gone", async () => {
    await h.db.run("INSERT INTO usage_daily (day, metric, amount) VALUES (?, 'ai_neurons', 9000) ON CONFLICT(day, metric) DO UPDATE SET amount = 9000", [new Date().toISOString().slice(0, 10)]);
    expect(await ask("Hello?")).toMatchObject({ status: 503, body: { error: { code: "ai_unavailable" } } });
    expect(prompts).toEqual([]);
  });

  it("spots a figure that was never looked up", () => {
    expect(unsupported("Par 71, 6,412 yards, opened 1911, with 3 loops.", '{"par":71,"yards":6412.4}')).toEqual(["1911"]);
    expect(unsupported("Wind of 12.3 m/s", "12.34")).toEqual([]);
    // Ids and seconds are digits, not facts. Dates and hours still count.
    const found = '{"id":"01a2a76b-49a8-72d0-95e0-c007a733dc43","at":"2026-12-24T14:30:55.123Z"}';
    expect(unsupported("It has 72 holes and 55 bunkers.", found)).toEqual(["72", "55"]);
    expect(unsupported("Rain at 14:30 on 24 December 2026.", found)).toEqual([]);
  });
});
