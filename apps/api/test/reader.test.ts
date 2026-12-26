/** The hub's own reader and sorter, with a scripted model. Every club here is made up. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { D1Adapter } from "../src/lib/db.js";
import { addsUp } from "../../../agent/read.mjs";
import { aiUsed, EYES, firstJson, MODEL } from "../src/services/ai.js";
import { setAutopilot } from "../src/services/autopilot.js";
import { pagesTurn, readerTurn } from "../src/services/reader.js";
import { noteSpent, usedToday } from "../src/lib/tally.js";
import { ownSite } from "../src/services/sites.js";
import { ADMIN, fixtureSource, harness, post, REVIEWER, seedVenue, VIEWER, type Harness } from "./helpers.js";

const PARS = [4, 3, 5, 4, 4, 3, 4, 5, 4], WHITE = [391, 164, 512, 405, 367, 188, 422, 541, 378];
const card = `<title>Card</title><p>All distances in yards.</p><table><tr><td>Hole</td><td>White</td><td>Par</td></tr>${PARS.map((p, i) => `<tr><td>${i + 1}</td><td>${WHITE[i]}</td><td>${p}</td></tr>`).join("")}</table>`;
const page = (b: string, type = "text/html") => new Response(b, { headers: { "content-type": type } });

/** What a model copies out of a picture of a card. `slip` changes one figure, as a misread would. */
const seen = (slip = 0) => `| Hole | White | Par |\n|---|---|---|\n${PARS.map((p, i) => `| ${i + 1} | ${WHITE[i]! + (i === 4 ? slip : 0)} | ${p} |`).join("\n")}\n| Out | 3,368 | 36 |`;
let picture = "";
let h: Harness, db: D1Adapter, asked: string[], answer: (prompt: string) => unknown, sites: Record<string, () => Response>, calls: string[];
beforeEach(async () => {
  asked = []; calls = []; answer = () => ({ facts: [] });
  const AI = {
    run: async (model: string, o: { messages: { content: string }[] }) => { if (model === EYES) return { choices: [{ message: { content: picture } }], usage: { prompt_tokens: 1000, completion_tokens: 500 } }; expect(model).toBe(MODEL); asked.push(o.messages[0]!.content); return { choices: [{ message: { content: "```json\n" + JSON.stringify(answer(o.messages[0]!.content)) + "\n```" } }], usage: { prompt_tokens: 1000, completion_tokens: 100 } }; },
    toMarkdown: async () => ({ id: "x", name: "page.pdf", mimeType: "application/pdf", format: "markdown", tokens: 1, data: `Distances in yards. secretary@club.example.test\n\n| Hole | White | Par |\n| --- | --- | --- |\n${PARS.map((p, i) => `| ${i + 1} | ${WHITE[i]} | ${p} |`).join("\n")}` }),
  } as unknown as Ai;
  h = await harness({ AI });
  db = new D1Adapter(h.env.CORE_DB);
  vi.stubGlobal("fetch", async (url: string) => { calls.push(url); return url.endsWith("/robots.txt") ? new Response("", { status: 404 }) : sites[url]?.() ?? new Response("", { status: 404 }); });
});
afterEach(async () => { vi.unstubAllGlobals(); await h.stop(); });

const venue = (id: string, name: string, website: string | null, locality = "Madeup") => db.run(
  "INSERT INTO venues (id, status, name, normalised_name, country_code, locality, website, is_fixture, created_at, updated_at) VALUES (?1, 'published', ?2, lower(?2), 'GB', ?4, ?3, 1, '2026-01-01', '2026-01-01')", [id, name, website, locality]);
const admin = (path: string, body: object = {}, as = ADMIN) => h.json(`/admin/api${path}`, { ...post(body), as });
async function roster(approve = true) {
  const s = (await admin("/sources", { ...fixtureSource, name: "Fictional club sites" })).body.id;
  if (approve) await admin(`/sources/${s}/review`, { status: "approved" });
  const i = (await admin("/integrations", { name: "Club websites", kind: "page", roster: true, source_id: s, every_hours: 2160 })).body.id;
  return { s, i, on: async () => { expect((await admin(`/integrations/${i}/test`)).body).toMatchObject({ ok: true }); expect((await admin(`/integrations/${i}/enabled`, { enabled: true })).status).toBe(200); } };
}
const work = () => db.all<{ url: string; state: string; detail: string | null; venue_id: string }>("SELECT url, state, detail, venue_id FROM work_items ORDER BY created_at, url");

describe("answers and addresses", () => {
  it("finds the data in an answer, however it's wrapped", () => {
    expect(firstJson('Sure {not json} here: {"a":"}\\"{","b":[1]} done')).toEqual({ a: '}"{', b: [1] });
    expect(() => firstJson("no idea")).toThrow();
  });
  it("only counts a club's own site", () => {
    expect(ownSite("http://www.dunes.example.test/home")).toBe("https://www.dunes.example.test/home");
    for (const u of ["https://www.facebook.com/dunes", "https://visitors.brsgolf.com/x", "https://forms.gle/x", "nonsense", "https://10.0.0.1/"]) expect(ownSite(u)).toBeNull();
  });
});

describe("cards published as a picture", () => {
  it("knows when a copied card adds up", () => {
    const plain = (t: string) => t.replace(/^\| ?/gm, "");
    expect(addsUp(plain(seen()))).toBe(true);
    expect(addsUp(plain(seen(1)))).toBe(false);
    expect(addsUp(plain(seen()).replace(/\n.*Out.*/, ""))).toBe(false);
    expect(addsUp("NONE")).toBe(false);
  });
  it("follows the picture on a scorecard page, and uses it only when it adds up", async () => {
    await venue("a", "Fictional Dunes", "https://dunes.example.test/"); await venue("b", "Fictional Moor", "https://moor.example.test/");
    const site = (u: string) => ({
      [`https://${u}/`]: () => page('<p>Welcome to the club.</p><a href="/scorecard">Scorecard</a>'),
      [`https://${u}/scorecard`]: () => page('<p>Here is our card for visitors.</p><img src="/logo.png"><img src="/img/IMG_20.jpg?w=900" alt="">'),
      [`https://${u}/img/IMG_20.jpg?w=900`]: () => page("not really a picture", "image/jpeg"),
    });
    sites = { ...site("dunes.example.test"), ...site("moor.example.test") };
    await (await roster()).on();
    picture = seen();
    for (let i = 0; i < 12; i++) { if (calls.some((c) => c.includes("IMG_20"))) picture = seen(1); await db.run("UPDATE site_visits SET last_at = '2026-01-01'"); await readerTurn(h.env, db); }
    const pics = (await work()).filter((w) => w.url.includes("IMG_20"));
    expect(pics.map((w) => w.state).sort()).toEqual(["done", "nothing"]);
    expect(pics.find((w) => w.state === "nothing")!.detail).toContain("adds up");
    expect(calls.some((c) => c.includes("logo"))).toBe(false);
    expect(await db.first("SELECT COUNT(*) AS n FROM claims WHERE field = 'length'")).toEqual({ n: 9 });
  });
});

describe("reading club websites", () => {
  it("sorts first when it's sorting's turn, even with pages waiting", async () => {
    await venue("a", "Fictional Dunes", "https://dunes.example.test/");
    sites = { "https://dunes.example.test/": () => page("<p>Welcome to the club.</p>") };
    await (await roster()).on();
    await readerTurn(h.env, db);
    answer = () => ({ venues: [{ n: 1, kind: "course", part_of: "" }] });
    await readerTurn(h.env, db, true);
    expect(await db.first("SELECT COUNT(*) AS n FROM venue_sorts")).toEqual({ n: 1 });
    expect((await work()).map((w) => w.state)).toEqual(["queued"]);
    await readerTurn(h.env, db, true); // nothing left to sort, so the turn isn't wasted
    expect((await work())[0]!.state).not.toBe("queued");
  });
  it("settles what a place is from its own website, once, and never over a person's choice", async () => {
    for (const [id, by] of [["a", null], ["b", "someone"]] as const) {
      await venue(id, `Fictional ${id} Golf Centre`, `https://${id}.example.test/`);
      await db.run("INSERT INTO venue_sorts (venue_id, kind, sorted_at, accepted_by, accepted_at) VALUES (?, 'unsure', '2026-01-01', ?, ?)", [id, by, by && "2026-01-01"]);
    }
    const about = () => page("<p>Our 18 hole course welcomes visitors. Green fees from 20 pounds.</p>");
    sites = { "https://a.example.test/": about, "https://b.example.test/": about };
    await (await roster()).on();
    for (let i = 0; i < 3; i++) await readerTurn(h.env, db);
    expect(await db.all("SELECT venue_id, kind, accepted_by FROM venue_sorts ORDER BY venue_id")).toEqual([{ venue_id: "a", kind: "course", accepted_by: "autopilot" }, { venue_id: "b", kind: "unsure", accepted_by: "someone" }]);
  });
  it("learns what a Japanese club calls itself in English, from its own footer", async () => {
    const body = "<p>" + "作文カントリー倶楽部へようこそ。美しい丘陵コースです。".repeat(4) + "</p>";
    await venue("a", "作文カントリー倶楽部", "https://dunes.example.test/"); await venue("b", "架空ゴルフ倶楽部", "https://moor.example.test/");
    sites = {
      "https://dunes.example.test/": () => page(`<title>作文カントリー倶楽部</title>${body}<p>Copyright © SAKUBUN COUNTRY CLUB All Rights Reserved.</p>`),
      "https://moor.example.test/": () => page(`${body}<p>Our sister courses: Sakubun Country Club, Fictional Moor Golf Club, Pretend Golf Club</p>`),
    };
    await (await roster()).on();
    for (let i = 0; i < 6; i++) { await db.run("UPDATE site_visits SET last_at = '2026-01-01'"); await readerTurn(h.env, db); }
    expect(await db.all("SELECT id, english_name, normalised_name FROM venues ORDER BY id")).toEqual([
      { id: "a", english_name: "Sakubun Country Club", normalised_name: expect.stringContaining("sakubun country club") }, { id: "b", english_name: null, normalised_name: "架空ゴルフ倶楽部" }]);
  });
  it("keeps the booking link without asking the model, and serves it once published", async () => {
    const { venueId } = await seedVenue(h);
    await db.run("UPDATE venues SET website = 'https://dunes.example.test/' WHERE id = ?", [venueId]);
    sites = { "https://dunes.example.test/": () => page(`<p>Welcome to the club.</p><a href="https://visitors.brsgolf.com/dunes">Book a tee time</a>`) };
    await setAutopilot(db, "admin@example.test", false);
    await (await roster()).on();
    await readerTurn(h.env, db); await readerTurn(h.env, db);
    expect(asked).toHaveLength(0);
    const claim = await db.first<{ field: string; value_json: string }>("SELECT field, value_json FROM claims WHERE entity_type = 'venue' AND status = 'pending'");
    expect(claim).toMatchObject({ field: "booking_url", value_json: '"https://visitors.brsgolf.com/dunes"' });
    const { id } = (await db.first<{ id: string }>("SELECT id FROM proposals WHERE state = 'needs_review'"))!;
    const done = await h.json(`/admin/api/proposals/${id}/publish`, { ...post({ approve_all: true }), as: REVIEWER });
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    expect((await db.first<{ booking_url: string }>("SELECT booking_url FROM venues"))!.booking_url).toBe("https://visitors.brsgolf.com/dunes");
    const served = (await h.json(`/v1/venues/${venueId}`, { token: h.tokens.read_api })).body;
    expect(JSON.stringify(served)).toContain("visitors.brsgolf.com/dunes"); expect(JSON.stringify(served)).toContain("Fictional Links Golf Club");
  });
  it("goes from the venues list to a scorecard in Review, without publishing or repeating itself", async () => {
    await venue("a", "Fictional Dunes", "http://dunes.example.test/");
    await venue("b", "Fictional Moor", "https://group.example.test/");
    await venue("c", "Fictional Vale", "https://group.example.test/");
    await venue("d", "Fictional Page", "https://www.facebook.com/x");
    sites = {
      "https://dunes.example.test/": () => page(`<h1>Fictional Dunes</h1><p>Welcome to the club, open to all.</p><a href="/scorecard">Scorecard</a><a href="/card.pdf">Course guide</a>`),
      "https://dunes.example.test/scorecard": () => page(card),
      "https://dunes.example.test/card.pdf": () => page("%PDF", "application/pdf"),
    };
    await setAutopilot(db, "admin@example.test", false);
    const r = await roster();
    await r.on();
    await readerTurn(h.env, db);
    expect((await work()).map((w) => [w.venue_id, w.state])).toEqual(expect.arrayContaining([["a", "queued"], ["b", "nothing"], ["c", "nothing"], ["d", "nothing"]]));
    await readerTurn(h.env, db);
    expect(asked).toHaveLength(0); // a home page with no scorecard costs nothing
    await readerTurn(h.env, db);
    await readerTurn(h.env, db);
    // Sorting what the page gave it takes a turn of its own, then it carries on reading.
    await readerTurn(h.env, db);
    expect(asked.length).toBeGreaterThan(0);
    const props = await db.all<{ root_id: string; state: string; created_via: string; created_by: string }>("SELECT root_id, state, created_via, created_by FROM proposals");
    // The web page and the PDF are about the same course, so they mustn't make two.
    expect(props).toHaveLength(2);
    expect(new Set(props.map((p) => p.root_id)).size).toBe(1);
    expect(props[0]).toMatchObject({ state: "needs_review", created_via: "agent", created_by: "token:hub-reader" });
    expect((await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM claims WHERE entity_type = 'hole_tee' AND field = 'length'"))!.n).toBe(18);
    expect((await db.first<{ venue_id: string }>("SELECT venue_id FROM courses"))!.venue_id).toBe("a");
    expect((await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM publications"))!.n).toBe(0);
    expect(await aiUsed(db)).toBe(asked.length * 10); // 1,000 in and 100 out, rounded up
    const before = calls.length;
    await readerTurn(h.env, db);
    await readerTurn(h.env, db);
    expect(calls.length).toBe(before);
    expect((await h.json("/admin/api/integrations", { as: VIEWER })).body.integrations[0]).toMatchObject({ roster: 1, status: "Working" });
  });

  it("reads on its own timer too, without sorting first or reading a page twice", async () => {
    await venue("a", "Fictional Dunes", "https://dunes.example.test/");
    sites = { "https://dunes.example.test/": () => page("<h1>Fictional Dunes</h1><p>An 18-hole links course.</p>") };
    await setAutopilot(db, "admin@example.test", false);
    await (await roster()).on();
    expect(await pagesTurn(h.env, db)).toBeNull(); // it leaves adding websites to the other timer
    await readerTurn(h.env, db);
    expect(await Promise.all([pagesTurn(h.env, db), pagesTurn(h.env, db)])).toEqual(expect.arrayContaining(["Read the website of Fictional Dunes", null]));
    expect(await db.all("SELECT field, value_json FROM claims WHERE status = 'pending'")).toEqual([{ field: "holes_total", value_json: "18" }]);
    expect(await pagesTurn({ ...h.env, AI_DAILY_NEURONS: "0" }, db)).toBeNull();
  });

  it("carries on with sites the code can read by itself once the AI's day is used up", async () => {
    await venue("a", "Fictional Dunes", "https://dunes.example.test/"); await venue("b", "Golf de Nulleparte", "https://nulleparte.example.test/");
    await db.run("UPDATE venues SET country_code = 'FR' WHERE id = 'b'");
    sites = { "https://dunes.example.test/": () => page("<p>An 18-hole course.</p>"), "https://nulleparte.example.test/": () => page("<p>Bienvenue sur notre parcours de 18 trous.</p>") };
    await setAutopilot(db, "admin@example.test", false); await (await roster()).on(); await readerTurn(h.env, db);
    const spent = { ...h.env, AI_DAILY_NEURONS: "0" };
    expect(await pagesTurn(spent, db)).toBe("Read the website of Golf de Nulleparte");
    expect(await pagesTurn(spent, db)).toBeNull();
    expect(asked).toEqual([]);
    expect(await db.all("SELECT entity_id, value_json FROM claims")).toEqual([{ entity_id: "b", value_json: "18" }]);
  });

  it("copies a known club's only scorecard without asking the model", async () => {
    await venue("a", "Fictional Dunes", "https://dunes.example.test/");
    sites = { "https://dunes.example.test/": () => page(card.replace("<p>", "<p>Fictional Dunes is an 18-hole course, par 70. ")) };
    await setAutopilot(db, "admin@example.test", false); await (await roster()).on();
    await readerTurn(h.env, db); await noteSpent(db, true); const before = (await usedToday(db)).writes;
    await pagesTurn(h.env, db); await noteSpent(db, true);
    expect((await usedToday(db)).writes - before).toBeLessThan(90); // the free plan's daily writes decide how many clubs get read
    expect(asked).toEqual([]);
    expect(await db.all("SELECT field, value_json FROM claims WHERE entity_type = 'course' ORDER BY field")).toEqual([{ field: "holes_count", value_json: "18" }, { field: "name", value_json: '"Fictional Dunes"' }, { field: "par_total", value_json: "70" }]);
    expect(await db.first("SELECT COUNT(*) AS n FROM claims WHERE entity_type = 'hole' AND field = 'par'")).toEqual({ n: 9 });
  });

  it("takes back a fact it read before the checks were tightened, keeps the rest, and reads the site again", async () => {
    const { venueId } = await seedVenue(h);
    await db.run("UPDATE venues SET website = 'https://dunes.example.test/' WHERE id = ?", [venueId]);
    sites = { "https://dunes.example.test/": () => page("<h1>Fictional Links</h1><p>The course was designed by Ada Fictional and opened in 1923.</p>") };
    await (await roster()).on();
    for (let i = 0; i < 4; i++) await readerTurn(h.env, db);
    const facts = () => db.first("SELECT designer, opened_year FROM venues WHERE id = ?", [venueId]);
    expect(await facts()).toEqual({ designer: "Ada Fictional", opened_year: 1923 });
    expect(await pagesTurn(h.env, db)).toContain("Checked facts");
    // What it might have kept under the old rules.
    await db.run("UPDATE claims SET value_json = '\"Madeup Digital\"', evidence = 'Proudly designed and built by Madeup Digital' WHERE field = 'designer'");
    await db.run("DELETE FROM kept_answers WHERE k = 'reader:rules'");
    expect(await pagesTurn(h.env, db)).toBe("Took wrong facts off 1 venue, to be read again");
    expect(await facts()).toEqual({ designer: null, opened_year: 1923 });
    expect((await h.json(`/v1/venues/${venueId}`, { token: h.tokens.read_api })).body.data ?? {}).not.toHaveProperty("designer", "Ada Fictional");
    expect(await db.first("SELECT status FROM claims WHERE field = 'designer'")).toEqual({ status: "rejected" });
    // Checked once, then never again until the rules change. The page gives the right answer this time.
    for (let i = 0; i < 3; i++) { await pagesTurn(h.env, db); await readerTurn(h.env, db); }
    expect(await facts()).toEqual({ designer: "Ada Fictional", opened_year: 1923 });
  });

  it("does nothing without an approved source, a model, or anything left of today's allowance", async () => {
    await venue("a", "Fictional Dunes", "https://dunes.example.test/");
    sites = { "https://dunes.example.test/": () => page(card) };
    const r = await roster(false);
    expect((await admin(`/integrations/${r.i}/test`)).status).toBe(403);
    await readerTurn(h.env, db);
    expect(await work()).toEqual([]);
    await admin(`/sources/${r.s}/review`, { status: "approved" });
    await r.on();
    const seen = calls.length;
    await readerTurn({ ...h.env, AI: undefined }, db);
    await readerTurn({ ...h.env, AI_DAILY_NEURONS: "0" }, db);
    expect(await work()).toEqual([]);
    expect(calls.length).toBe(seen);
  });
});

describe("sorting requests", () => {
  it("suggests from our own venues only, and a person decides", async () => {
    await venue("v1", "Imaginary Heath Golf Club", null, "Eastham");
    await venue("v2", "Imaginary Heath Park", null, "Westham");
    const add = (id: string, name: string, venueId: string, n: number) => db.run("INSERT INTO course_requests (id, requested_name, normalised_name, country_code, demand_count, status, first_requested_at, last_requested_at, found, venue_id, looked_at, created_at, updated_at) VALUES (?1, ?2, lower(?2), 'GB', ?4, 'pending', '2026-01-01', '2026-01-01', 'maybe', ?3, '2026-01-01', '2026-01-01', '2026-01-01')", [id, name, venueId, n]);
    await add("r1", "Imaginary Heath West", "v1", 5);
    await add("r2", "Provider Only Links", "lic-1", 4);
    await add("r3", "Imaginary Heath", "v2", 3);
    answer = () => ({ answers: [{ request: 1, venue: 2, sure: true }, { request: 3, venue: 1, sure: false }, { request: 9, venue: 1, sure: true }, { request: 2, venue: 1, sure: true }] });
    await readerTurn(h.env, db);
    expect(asked.filter((a) => a.startsWith("Golfers typed"))).toHaveLength(1);
    expect(asked[0]).not.toContain("Provider Only");
    const list = async (f = "") => (await h.json(`/admin/api/requests?found=${f}`, { as: VIEWER })).body;
    expect(await list("ai")).toMatchObject({ total: 1, suggestions: 1, requests: [{ id: "r1", found: "maybe", ai_venue_name: expect.stringContaining("Imaginary Heath") }] });
    await readerTurn(h.env, db);
    // The request isn't asked about again. With nothing left to sort, the turn goes to the next job.
    expect(asked.filter((a) => a.startsWith("Golfers typed"))).toHaveLength(1);
    expect((await admin("/requests/accept-suggestions", {}, VIEWER)).status).toBe(403);
    expect((await admin("/requests/accept-suggestions", {}, REVIEWER)).body).toEqual({ accepted: 1 });
    expect((await admin("/requests/r2/decide", { venue_id: null }, REVIEWER)).status).toBe(200);
    expect((await admin("/requests/r3/decide", { venue_id: "v1" }, REVIEWER)).status).toBe(200);
    expect((await admin("/requests/r3/decide", { venue_id: "nope" }, REVIEWER)).status).toBe(404);
    expect((await list()).counts).toEqual(expect.arrayContaining([expect.objectContaining({ found: "held", n: 2 }), expect.objectContaining({ found: "none", n: 1 })]));
  });
});

describe("reading a club's own details", () => {
  const read = async (text: string, facts: unknown, want = ["opening_hours", "phone", "designer", "opened_year", "holes_total"]) => {
    let said = "";
    const { readDetails } = await import("../../../agent/read.mjs");
    return { out: await readDetails({ title: null, text }, async (p: string) => { said = p; return { facts }; }, want), said };
  };
  const PAGE = "Welcome to Imaginary Heath\nOur menu changes weekly\nThe restaurant has a lovely view\nThe course is open Monday to Sunday 7am to 8pm\nDesigned by Ada Fictional in 1923, when the club was founded\nCall 01234 567890";
  it("keeps what the page says, word for word, and drops the rest", async () => {
    const { out, said } = await read(PAGE, [
      { fact: "opening_times", value: "Monday to Sunday 7am to 8pm", quote: "" }, { fact: "designer", value: "Ada Fictional", quote: "" }, { fact: "year_opened", value: "1923", quote: "" },
      { fact: "phone", value: "09999 000000", quote: "" }, { fact: "number_of_holes", value: "18", quote: "" }]);
    expect(out.map((v) => [v.field, v.value])).toEqual([["opening_hours", "Monday to Sunday 7am to 8pm"], ["designer", "Ada Fictional"], ["opened_year", 1923]]);
    expect(said).not.toContain("Our menu changes weekly");
  });
  it("turns down answers that aren't what was asked for", async () => {
    const says = async (line: string, fact: string, value: string) => (await read(line, [{ fact, value }])).out.map((v) => v.value);
    expect(await says("© Imaginary Heath 2025. Proudly designed and built by Madeup Digital for the golf course", "designer", "Madeup Digital")).toEqual([]);
    expect(await says("Our greens were designed to imaginary PGA standards on the course", "designer", "imaginary PGA standards")).toEqual([]);
    expect(await says("The Ada Fictional designed course is a joy", "designer", "The Ada Fictional designed course is a joy")).toEqual(["Ada Fictional"]);
    for (const hours of ["Monday 7am - 8pm", "Sunday 27th December 10am - 4pm", "Weekends 7am - 8pm £30", "Mon - Fri 8.30am - 4pm", "8:00am"]) expect(await says(`Open ${hours}`, "opening_times", hours), hours).toEqual([]);
    for (const hours of ["daily from 8am to 8pm", "7.30am until dusk", "Mon-Sun: 7:00 am - 6:00 pm", "Dawn til Dusk (Mon-Fri) Dawn til 4pm (Sat-Sun)"]) expect(await says(`Open ${hours}`, "opening_times", hours), hours).toEqual([hours]);
    expect(await says("Play the 9 holes twice and it feels like a full 18 hole course", "number_of_holes", "18")).toEqual([]);
    expect(await says("The opening of the imaginary railway in 1866 brought golfers", "year_opened", "1866")).toEqual([]);
  });
  it("finds the designer without a model when the page says so plainly", async () => {
    const { plainFacts } = await import("../../../agent/read.mjs");
    const say = (t: string) => plainFacts(t, ["designer"]).map((f) => f.value);
    expect(say("The course was designed by renowned architect Ada Fictional and opened in 1923.")).toEqual(["Ada Fictional"]);
    expect(say("The Old Course, designed by A. B. Fictional, C. D. Madeup and E. F. Pretend, is lovely")).toEqual(["A. B. Fictional, C. D. Madeup and E. F. Pretend"]);
    for (const t of ["Website designed by Ada Fictional", "The course was designed by local members", "The first course was designed by Ada Fictional.\nThe second course was designed by Bob Pretend."]) expect(say(t), t).toEqual([]);
  });
  it("asks nothing when there's nothing missing, or nothing to read", async () => {
    expect(await read(PAGE, [], [])).toEqual({ out: [], said: "" });
    expect(await read("Welcome\nA lovely place", [])).toEqual({ out: [], said: "" });
  });
});
