/** Linking other platforms: mapped imports, notifications, notes, assistants and the Foundry routes. Fictional data only. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyMapping, applyNotes, checkMapping, countryOf, nextUrl, parseCsv, plain, readBody, shapeOf, suggest, suggestNotes, type Mapping } from "@hub/schema";
import { D1Adapter } from "../src/lib/db.js";
import { deliver, deliverDue, getHook, sign } from "../src/services/hooks.js";
import { redact, toQuery } from "../src/services/brain.js";
import { ADMIN, fixtureSource, harness, post, put, REVIEWER, VIEWER, type Harness } from "./helpers.js";

const club = (n: number, over: object = {}) => ({ id: n, club_name: `Fictional Club ${n}`, address: { town: "Madeup", postcode: "ZZ1 1ZZ" }, country: "England", lat: `${51 + n / 10}`, lng: -1 - n / 10, web: "www.fictional.test", ...over });
const json = (v: unknown, type = "application/json") => new Response(typeof v === "string" ? v : JSON.stringify(v), { headers: { "content-type": type } });

describe("reading what an address returns", () => {
  const url = "https://api.example.test/clubs?page=1";
  it("finds the list, its fields and the next page", () => {
    const s = shapeOf(JSON.stringify({ meta: { total: 3 }, data: { clubs: [club(1), club(2)] }, links: { next: "/clubs?page=2" } }), "application/json", url);
    expect(s).toMatchObject({ kind: "records", list: "data.clubs", count: 2, next: { how: "link", at: "links.next" } });
    const m = suggest(s, "acme");
    expect(m).toMatchObject({ id: "id", fields: { name: { from: "club_name" }, country_code: { from: "country" }, locality: { from: "address.town" }, latitude: { from: "lat" }, longitude: { from: "lng" }, website: { from: "web" } } });
    expect(applyMapping({ data: { clubs: [club(1)] } }, m).rows[0]).toMatchObject({ id: { system: "acme", value: "1" }, values: { name: "Fictional Club 1", country_code: "GB", latitude: 51.1, website: "https://www.fictional.test" } });
  });
  it("reads CSV, GeoJSON and OpenAPI, and leaves feeds and pages to the agent", () => {
    expect(parseCsv('\ufeffname;note\r\n"A ""quoted""; name";x\r\n')).toEqual([{ name: 'A "quoted"; name', note: "x" }]);
    const csv = shapeOf("id,name,country,lat,lng\n1,Fictional,Ireland,53,-6\n", "text/csv", url);
    expect(applyMapping(parseCsv("id,name,country,lat,lng\n1,Fictional,Ireland,53,-6\n"), suggest(csv, "acme")).rows[0]!.values).toMatchObject({ country_code: "IE", latitude: 53 });
    const geo = shapeOf(JSON.stringify({ type: "FeatureCollection", features: [{ id: "a", properties: { name: "Fictional" }, geometry: { type: "Point", coordinates: [-1, 51] } }] }), "application/json", url);
    expect(suggest(geo, "acme").fields).toMatchObject({ latitude: { from: "geometry.coordinates.1" }, longitude: { from: "geometry.coordinates.0" } });
    expect(shapeOf(JSON.stringify({ openapi: "3.1.0", servers: [{ url: "https://api.example.test/v2" }], paths: { "/clubs": { get: { summary: "Clubs" } }, "/clubs/{id}": { get: {} } } }), "application/json", url).endpoints).toEqual([{ url: "https://api.example.test/v2/clubs", summary: "Clubs" }]);
    expect(shapeOf("<?xml version='1.0'?><rss><channel/></rss>", "text/xml", url).kind).toBe("feed");
    expect(shapeOf("<!doctype html><p>Hi", "text/html", url).kind).toBe("page");
  });
  it("skips what it can't use and says why, and never leaves the site", () => {
    const m: Mapping = { entity: "venue", list: "", id: "id", system: "acme", next: { how: "link", at: "next" }, fields: { name: { from: "club_name" }, country_code: { is: "GB" }, latitude: { from: "lat" }, longitude: { from: "lng" } } };
    const r = applyMapping([club(1), club(2, { lat: null }), club(3, { lat: 0, lng: 0 }), club(4, { id: null }), club(5, { club_name: "" })] as never, m);
    expect(r.rows).toHaveLength(1);
    expect(r.skipped.map((s) => s.why)).toEqual(["no location", "no location", "no id", "no name"]);
    expect(nextUrl({ next: "https://elsewhere.test/x" }, m, url, 1, 5)).toBeNull();
    expect(nextUrl({ next: "?page=2" }, m, url, 1, 5)).toBe("https://api.example.test/clubs?page=2");
    expect(nextUrl({}, { ...m, next: { how: "page", param: "page" } }, url, 1, 5)).toBe("https://api.example.test/clubs?page=2");
    expect(nextUrl({}, { ...m, next: { how: "page", param: "page" } }, url, 9, 0)).toBeNull();
    expect(checkMapping({ ...m, fields: { constructor: { from: "x" } } })).toBeNull();
    expect([countryOf("Scotland"), countryOf("Germany"), countryOf("uk"), countryOf("Nowhereland")]).toEqual(["GB", "DE", "GB", null]);
  });
});

const FEED = `<?xml version="1.0"?><rss version="2.0"><channel><title>Fictional news</title>
<item><guid>n-1</guid><title>Greens &amp; tees</title><link>https://news.example.test/1</link><pubDate>Tue, 01 Dec 2026 09:00:00 GMT</pubDate><description><![CDATA[<p>The new <b>irrigation</b> plan.</p><script>alert(1)</script><p>Second line</p>]]></description></item>
<item><guid>n-2</guid><title>No words</title><link>https://news.example.test/2</link></item></channel></rss>`;
describe("reading notes", () => {
  const url = "https://api.example.test/posts";
  it("reads feeds, WordPress and plain APIs into tidy text", () => {
    const s = shapeOf(FEED, "application/rss+xml", url);
    expect(s).toMatchObject({ kind: "feed", count: 2 });
    const r = applyNotes(readBody(FEED, "text/xml")!.body, suggestNotes(s, "news"));
    expect(r.rows).toEqual([{ id: "news:item:n-1", title: "Greens & tees", body: "The new irrigation plan.\nSecond line", url: "https://news.example.test/1", date: "2026-12-01" }]);
    expect(r.skipped).toEqual([{ n: 2, why: "no text" }]);
    const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>a1</id><title>One</title><link rel="self" href="https://x.example.test/self"/><link rel="alternate" href="https://x.example.test/1"/><updated>2026-01-02T00:00:00Z</updated><summary>Text &lt;em&gt;here&lt;/em&gt;</summary></entry></feed>`;
    expect(applyNotes(readBody(atom, "")!.body, suggestNotes(shapeOf(atom, "", url), "news")).rows[0]).toMatchObject({ url: "https://x.example.test/1", body: "Text here", date: "2026-01-02" });
    const wp = [{ id: 7, date: "2026-03-04T10:00:00", link: "https://blog.example.test/7", title: { rendered: "Caf&eacute; &#8211; hours" }, content: { rendered: "<h2>Open</h2><ul><li>Mon</li></ul>" } }];
    expect(applyNotes(wp, suggestNotes(shapeOf(JSON.stringify(wp), "application/json", url), "blog")).rows[0]).toEqual({ id: "blog:item:7", title: "Caf\u00e9 \u2013 hours", body: "Open\n\n- Mon", url: "https://blog.example.test/7", date: "2026-03-04" });
    expect(plain("5 < 6 and a > b")).toBe("5 < 6 and a > b");
  });
});

describe("connections", () => {
  let h: Harness;
  const calls: { url: string; init: RequestInit }[] = [];
  let answer: (url: string) => Response;
  beforeEach(async () => {
    h = await harness();
    calls.length = 0;
    vi.stubGlobal("fetch", async (u: string | URL | Request, init: RequestInit = {}) => { const url = String(u instanceof Request ? u.url : u); calls.push({ url, init }); return url.endsWith("/robots.txt") ? new Response("", { status: 404 }) : answer(url); });
  });
  afterEach(async () => { vi.unstubAllGlobals(); await h.stop(); });
  const as = ADMIN;
  const source = async (over: object = {}, approve = true) => {
    const s = await h.json("/admin/api/sources", { ...post({ ...fixtureSource, ...over }), as });
    if (approve) await h.json(`/admin/api/sources/${s.body.id}/review`, { ...post({ status: "approved" }), as });
    return s.body.id as string;
  };
  const connect = async (source_id: string, name = "Fictional API") => {
    const url = "https://api.example.test/clubs";
    const seen = await h.json("/admin/api/connect/look", { ...post({ source_id, url, auth_type: "none" }), as });
    const body = { name, kind: "api", purpose: "import", source_id, url, auth_type: "none", every_hours: 24, mapping: seen.body.mapping };
    const { body: made } = await h.json("/admin/api/integrations", { ...post(body), as });
    const test = await h.json(`/admin/api/integrations/${made.id}/test`, { ...post({}), as });
    expect(test.body).toMatchObject({ ok: true });
    await h.json(`/admin/api/integrations/${made.id}/enabled`, { ...post({ enabled: true }), as });
    return { id: made.id as string, body };
  };
  const run = async (id: string) => { for (;;) { const r = await h.json(`/admin/api/integrations/${id}/run`, { ...post({}), as }); if (!r.body.more) return r; } };
  const publish = async (id: string) => { for (;;) { const r = await h.json(`/admin/api/imports/${id}/publish`, { ...post({}), as: REVIEWER }); if (r.body.state !== "publishing") return r.body; } };

  it("makes no request for a source nobody approved, or one that can't be stored", async () => {
    answer = () => json([club(1)]);
    for (const id of [await source({}, false), await source({ name: "No storing", can_store: false })]) {
      const r = await h.json("/admin/api/connect/look", { ...post({ source_id: id, url: "https://api.example.test/clubs", auth_type: "none" }), as });
      expect(r.status).toBeGreaterThanOrEqual(400);
    }
    expect((await h.json("/admin/api/connect/look", { ...post({}), as: REVIEWER })).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("puts notes on their own shelf, page by page, only when the terms allow AI", async () => {
    answer = (u) => json({ results: u.includes("page=2") ? [{ id: "c", title: "Third", content: "Bunker sand order", updated_at: "2026-02-03" }] : [{ id: "a", title: "First", content: "Winter tee mats" }, { id: "b", title: "Second", content: "Made up, sk-abcdefghijklmnop1234" }], next: u.includes("page=2") ? null : "/posts?page=2" });
    const look = { url: "https://api.example.test/posts", auth_type: "none", into: "notes" };
    const no = await source({ name: "Fictional closed blog", can_use_with_ai: false });
    expect((await h.json("/admin/api/connect/look", { ...post({ ...look, source_id: no }), as })).status).toBe(403);
    expect(calls).toHaveLength(0);
    const source_id = await source({ name: "Fictional blog", can_use_with_ai: true, can_redistribute: false });
    const seen = await h.json("/admin/api/connect/look", { ...post({ ...look, source_id }), as });
    expect(seen.body.mapping).toMatchObject({ entity: "note", system: "fictional_blog", fields: { title: { from: "title" }, body: { from: "content" } } });
    const made = await h.json("/admin/api/integrations", { ...post({ name: "Fictional blog", kind: "api", purpose: "import", source_id, url: look.url, auth_type: "none", every_hours: 24, mapping: seen.body.mapping }), as });
    const at = `/admin/api/integrations/${made.body.id}`;
    expect((await h.json(`${at}/test`, { ...post({}), as })).body).toMatchObject({ ok: true, found: ["First", "Second"] });
    await h.json(`${at}/enabled`, { ...post({ enabled: true }), as });
    expect((await run(made.body.id)).body).toMatchObject({ ok: true, queued: 3, detail: "3 notes up to date" });
    expect((await h.json("/admin/api/notes?q=bunker", { as: VIEWER })).body.hits).toMatchObject([{ title: "Third", shelf_name: "Fictional blog" }]);
    expect(JSON.stringify((await h.json("/admin/api/notes/fictional_blog:item:b", { as: VIEWER })).body)).not.toContain("abcdefghijklmnop1234");
    const map = (await h.json("/admin/api/map", { as: VIEWER })).body;
    expect(map.inputs.filter((x: { to: string }) => x.to === "notes")).toHaveLength(1);
    expect(map.review.lists).toBe(0);
  });

  it("reads every page without the agent, waits for a person, then sends only differences", async () => {
    const pages: Record<string, unknown> = { "https://api.example.test/clubs": { clubs: Array.from({ length: 45 }, (_, i) => club(i + 1)), next: "https://api.example.test/clubs?page=2" }, "https://api.example.test/clubs?page=2": { clubs: [club(46), club(47, { lat: null })], next: null } };
    answer = (u) => json(pages[u]);
    // The terms don't allow AI, which is fine because none is used.
    const { id } = await connect(await source({ can_use_with_ai: false }));
    const first = await run(id);
    expect(first.body).toMatchObject({ ok: true, queued: 46 });
    expect(first.body.detail).toContain("1 with no location");
    expect((await h.json("/v1/venues", { token: h.tokens.read_api })).body.data).toHaveLength(0);
    expect((await h.json(`/admin/api/integrations/${id}/run`, { ...post({}), as })).body.error.code).toBe("list_waiting");
    expect(await publish(first.body.import_id)).toMatchObject({ state: "done", published: 46 });
    expect((await h.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM work_items"))!.n).toBe(0);

    expect((await run(id)).body.detail).toContain("Nothing new");
    expect((await h.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM import_batches"))!.n).toBe(1);

    (pages["https://api.example.test/clubs"] as { clubs: object[] }).clubs[0] = club(1, { club_name: "Fictional Renamed", phone: "01234 567890" });
    const second = await run(id);
    expect(second.body).toMatchObject({ queued: 1 });
    expect(await publish(second.body.import_id)).toMatchObject({ changed: 1, published: 0 });
    const v = (await h.json("/v1/venues?q=renamed", { token: h.tokens.read_api })).body.data[0];
    expect(v).toMatchObject({ name: "Fictional Renamed", version: 2 });
  });

  it("fills gaps but never overwrites another source", async () => {
    answer = () => json([club(1)]);
    const a = await connect(await source({ name: "First source" }), "First");
    await publish((await run(a.id)).body.import_id);
    // The second source calls the same place by the same name in the same spot, so it links.
    answer = () => json([club(1, { web: "https://other.fictional.test", phone: "01234 567890" })]);
    const b = await connect(await source({ name: "Second source" }), "Second");
    expect(await publish((await run(b.id)).body.import_id)).toMatchObject({ linked: 1, changed: 1, held: 0 });
    const next = (await run(b.id)).body;
    const done = await publish(next.import_id);
    expect(done).toMatchObject({ changed: 0, held: 1 });
    const venue = (await h.json("/v1/venues", { token: h.tokens.read_api })).body.data[0];
    const full = (await h.json(`/v1/venues/${venue.id}`, { token: h.tokens.read_api })).body;
    expect(full.values).toMatchObject({ website: "https://www.fictional.test", phone: "01234 567890" });
    expect(full.provenance.phone.source_name).toBe("Second source");
    expect((await h.json(`/admin/api/imports/${next.import_id}`, { as })).body.held[0].clash).toEqual([{ field: "website", ours: "https://www.fictional.test", from: "First source", theirs: "https://other.fictional.test" }]);
  });

  it("drops a half-read list when a page fails, and when the connection is edited", async () => {
    answer = (u) => (u.includes("page=2") ? new Response("no", { status: 500 }) : json({ clubs: [club(1)], next: "https://api.example.test/clubs?page=2" }));
    const { id, body } = await connect(await source());
    expect((await run(id)).body.ok).toBe(false);
    expect((await h.db.first<{ n: number }>("SELECT (SELECT COUNT(*) FROM import_batches) + (SELECT COUNT(*) FROM import_parts) AS n"))!.n).toBe(0);
    expect((await h.json(`/admin/api/integrations/${id}`, { ...put(body), as })).body.enabled).toBe(false);
  });

  describe("telling other platforms", () => {
    const make = async (over: object = {}) => (await h.json("/admin/api/hooks", { ...post({ name: "Fictional receiver", url: "https://hooks.example.test/in/very-private", style: "events", ...over }), as })).body;
    const add = async (n: number) => { answer = () => json([club(n)]); const c = await connect(await source({ name: `S${n}` }), `C${n}`); await publish((await run(c.id)).body.import_id); };

    it("signs each message, sends each change once, and holds its place while the other end is down", async () => {
      const hook = await make();
      expect((await h.json(`/admin/api/hooks/${hook.id}/enabled`, { ...post({ enabled: true }), as })).body.error.code).toBe("not_tested");
      answer = () => new Response("ok");
      expect((await h.json(`/admin/api/hooks/${hook.id}/test`, { ...post({}), as })).body.ok).toBe(true);
      await h.json(`/admin/api/hooks/${hook.id}/enabled`, { ...post({ enabled: true }), as });
      await add(1);
      answer = () => new Response("down", { status: 503 });
      const db = new D1Adapter(h.env.CORE_DB);
      await deliverDue(h.env, db);
      expect(await getHook(db, hook.id)).toMatchObject({ last_ok: 0, failures: 1, sent: 0 });
      calls.length = 0;
      await deliverDue(h.env, db); // still backing off
      expect(calls).toHaveLength(0);
      answer = () => new Response("ok");
      expect(await deliver(h.env, db, await getHook(db, hook.id), "https://hub.example.test")).toMatchObject({ sent: 1, ok: true });
      const { init } = calls.at(-1)!;
      const head = new Headers(init.headers);
      expect(head.get("webhook-signature")).toBe(await sign(hook.signing_key, head.get("webhook-id")!, Number(head.get("webhook-timestamp")), String(init.body)));
      expect(init.redirect).toBe("manual");
      expect(JSON.parse(String(init.body)).data[0]).toMatchObject({ change: "published", type: "venue", name: "Fictional Club 1", url: expect.stringContaining("https://hub.example.test/v1/venues/") });
      expect(await deliver(h.env, db, await getHook(db, hook.id), "https://hub.example.test")).toMatchObject({ sent: 0 });
      const { signing_key } = (await h.json(`/admin/api/hooks/${hook.id}/key`, { ...post({}), as })).body;
      expect(signing_key).toMatch(/^whsec_/);
      expect(signing_key).not.toBe(hook.signing_key);
    });

    it("writes plain words for Slack, and never shows or logs the whole address", async () => {
      const hook = await make({ style: "slack" });
      expect(hook.signing_key).toBeNull();
      await add(1);
      answer = () => new Response("ok");
      const db = new D1Adapter(h.env.CORE_DB);
      await deliver(h.env, db, await getHook(db, hook.id), "https://hub.example.test");
      expect(JSON.parse(String(calls.at(-1)!.init.body))).toEqual({ text: "Golf Data Hub: 1 venue published, including Fictional Club 1." });
      for (const p of ["/admin/api/hooks", "/admin/api/audit"]) expect(JSON.stringify((await h.json(p, { as })).body)).not.toContain("very-private");
      expect((await h.json("/admin/api/hooks", { ...post({ name: "x", url: "http://10.0.0.1/", style: "slack" }), as })).status).toBe(400);
      expect((await h.json("/admin/api/hooks", { ...post({ name: "x", url: "https://a.example.test/", style: "slack" }), as: REVIEWER })).status).toBe(403);
    });
  });

  describe("notes and assistants", () => {
    const key = async (body: object) => (await h.json("/admin/api/tokens", { ...post(body), as })).body.token as string;
    const call = async (token: string, name: string, args: object = {}) => { const r = (await h.json("/mcp", { ...post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }), token })).body; return r.error ?? (r.result.isError ? r.result : JSON.parse(r.result.content[0].text)); };
    const note = { id: "wiki:page:1", title: "Fictional handicap plan", body: "We agreed to show the course handicap before the first tee. The api key is abcd1234efgh5678.", date: "2026-12-01" };

    it("keeps notes to keys that are allowed them, and each sender to its own shelf", async () => {
      const send = await key({ name: "Wiki", scope: "intake", shelf: "wiki" });
      expect((await h.json("/intake/notes", { ...post({ name: "Fictional wiki", notes: [note] }), token: send })).body).toMatchObject({ received: 1, saved: "changed", removed_secrets: 1 });
      expect((await h.json("/intake/notes", { ...post({ notes: [note] }), token: send })).body.saved).toBe("unchanged");
      expect((await h.json("/intake/notes", { ...post({ notes: [{ ...note, id: "other:page:1" }] }), token: send })).status).toBe(400);
      // One an admin removes stays out, however often it's sent. So does anything with a title on the list.
      const gone = { ...note, id: `${note.id}-gone`, title: "Fictional handover" };
      await h.json("/intake/notes", { ...post({ notes: [gone] }), token: send });
      const path = `/admin/api/notes/${encodeURIComponent(gone.id)}`;
      expect((await h.json(`${path}/keep-out`, { ...post({}), as: VIEWER })).status).toBe(403);
      expect((await h.json(`${path}/keep-out`, { ...post({}), as: ADMIN })).status).toBe(200);
      await h.env.BRAIN_DB!.prepare("INSERT INTO kept_out VALUES ('fictional secret', 'test', '2026-01-01')").run();
      expect((await h.json("/intake/notes", { ...post({ notes: [gone, { ...note, id: `${note.id}-two`, title: "Fictional Secret" }] }), token: send })).body.saved).toBe("unchanged");
      expect((await h.json(path, { as: ADMIN })).status).toBe(404);
      expect((await h.json("/intake/notes", { ...post({ notes: [note] }), token: h.tokens.intake })).status).toBe(403);
      expect((await h.json("/intake/notes", { ...post({ notes: [note] }), token: h.tokens.read_api })).status).toBe(403);

      expect((await call(h.tokens.read_api, "search_notes", { query: "handicap" })).code).toBe(-32602);
      const reader = await key({ name: "Claude", scope: "read_api", notes: true });
      const found = await call(reader, "search_notes", { query: "what did we agree about handicaps?" });
      expect(found.notes[0]).toMatchObject({ id: "wiki:page:1", shelf_name: "Fictional wiki", date: "2026-12-01" });
      const full = await call(reader, "read_note", { id: "wiki:page:1" });
      expect(full.body).toContain("[removed]");
      expect(full.body).not.toContain("abcd1234");
      expect((await h.json("/admin/api/notes?q=handicap", { as: VIEWER })).body.hits).toHaveLength(1);
      expect((await h.json("/admin/api/notes/wiki%3Apage%3A1", { as: VIEWER })).body.title).toBe(note.title);
      expect((await h.json("/admin/api/notes?q=handicap", { token: reader })).status).toBe(403);
      expect((await h.json("/v1/notes", { token: reader })).status).toBe(404);
      await h.json("/intake/notes", { ...post({ notes: [{ ...note, body: "Now about putting." }] }), token: send });
      expect((await call(reader, "search_notes", { query: "course handicap tee" })).notes).toHaveLength(1); // the title still matches some of it
      expect((await call(reader, "search_notes", { query: "agreed" })).notes).toHaveLength(0);
    });

    it("gives an assistant the approved golf data, read only, and the agent only its own tools", async () => {
      answer = () => json([club(1)]);
      const c = await connect(await source());
      await publish((await run(c.id)).body.import_id);
      const list = async (token: string) => (await h.json("/mcp", { ...post({ jsonrpc: "2.0", id: 1, method: "tools/list" }), token })).body.result.tools as { name: string; annotations?: object }[];
      const tools = await list(h.tokens.read_api);
      expect(tools.map((t) => t.name)).toEqual(["search_venues", "venues_near", "get_venue", "conditions_at_venue", "best_time_of_year", "where_to_play", "recalls", "search_courses", "get_course", "get_scorecard", "search_equipment", "get_equipment", "golf_guide", "tournaments", "most_requested_courses", "recent_changes"]);
      expect(tools.every((t) => (t.annotations as { readOnlyHint: boolean }).readOnlyHint)).toBe(true);
      expect((await list(h.tokens.agent)).map((t) => t.name)).toContain("submit_values");
      const { data } = await call(h.tokens.read_api, "search_venues", { query: "fictional" });
      expect((await call(h.tokens.read_api, "get_venue", { id: data[0].id })).provenance.name.source_name).toBe(fixtureSource.name);
      expect((await call(h.tokens.read_api, "get_venue", { id: "../export/courses" })).isError).toBe(true);
      expect((await call(h.tokens.read_api, "submit_values")).code).toBe(-32602);
      expect((await call(h.tokens.agent, "search_venues")).code).toBe(-32602);
      expect((await h.json("/mcp", { ...post({ jsonrpc: "2.0", id: 1, method: "tools/list" }), token: h.tokens.pipeline })).status).toBe(403);
    });

    it("strips secrets and treats what's typed as words, not search syntax", () => {
      expect(redact("password: hunter2hunter2 and sk-abcdefghijklmnop1234 and postgres://a:b@host/db").text).toBe("password: [removed] and [removed] and [removed]host/db");
      expect(redact("The secret of good putting is practice. Our API key page needs work.").found).toBe(0);
      expect(toQuery('"tee" OR NEAR(x) - *')).toBe('"tee" "near"* "x"');
    });

    it("keeps only the course, country and total from requests", async () => {
      const send = (requests: object[]) => h.json("/intake/course-requests", { ...post({ requests }), token: h.tokens.intake });
      expect((await send([{ name: "Fictional Links", country: "England", count: 3, email: "someone@example.test" }, { name: "mail me someone@example.test" }])).body).toEqual({ received: 2, kept: 1, left_out: 1 });
      await send([{ name: "FICTIONAL LINKS", country: "GB", count: 5 }]);
      const rows = await h.db.all<Record<string, unknown>>("SELECT * FROM course_requests");
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ demand_count: 5, country_code: "GB" });
      expect(JSON.stringify(rows)).not.toContain("@");
    });

    it("knows which platforms are connected without naming a key, and slows a key that won't stop", async () => {
      const made = await h.json("/admin/api/tokens", { ...post({ name: "Fictional app", scope: "read_api", platform: "app" }), as: ADMIN });
      const app = async () => (await h.json("/admin/api/platforms", { as: VIEWER })).body.keys.find((k: { platform: string }) => k.platform === "app");
      expect(await app()).toEqual({ platform: "app", keys: 1, last_used_at: null });
      expect((await h.json("/v1/venues", { token: made.body.token })).status).toBe(200);
      expect((await app()).last_used_at).toMatch(/^20/);
      expect(JSON.stringify((await h.json("/admin/api/platforms", { as: VIEWER })).body)).not.toMatch(/Fictional|ghub_/);
      expect((await h.json("/admin/api/tokens", { ...post({ name: "x", scope: "read_api", platform: "Not a name" }), as: ADMIN })).status).toBe(400);
      h.env.KEY_LIMIT = { limit: async ({ key }) => ({ success: key !== made.body.id }) };
      const slowed = await h.fetch("/v1/venues", { token: made.body.token });
      expect(slowed.status).toBe(429); expect(slowed.headers.get("retry-after")).toBe("60");
      expect((await h.json("/v1/venues", { token: h.tokens.read_api })).status).toBe(200);
      delete h.env.KEY_LIMIT;
      await h.json(`/admin/api/tokens/${made.body.id}`, { method: "DELETE", as: ADMIN }); expect(await app()).toBeUndefined();
    });

    it("answers Foundry's golf console on the routes it already uses", async () => {
      const login = (password: string) => h.json("/foundry/api/v1/auth/token/", post({ username: "foundry", password }));
      expect((await login("wrong")).status).toBe(401);
      expect((await login(h.tokens.pipeline)).status).toBe(401);
      const { access } = (await login(h.tokens.read_api)).body;
      expect((await h.json("/foundry/api/v1/stats/", { token: access })).body).toMatchObject({ courses: 0, clubs: 0, by_country: [] });
      expect((await h.json("/foundry/api/v1/sources/", { token: access })).body._total).toBe(0);
      for (const p of ["activity/?limit=20", "cron-status/", "courses/?page=1&page_size=1"]) expect((await h.json(`/foundry/api/v1/${p}`, { token: access })).status).toBe(200);
      expect((await h.json("/foundry/api/v1/stats/")).status).toBe(401);
    });
  });
});
