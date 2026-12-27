/** The hub's timers: what they note down, what the Jobs page says, and what they can read without a model. Everything here is fictional. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clubPhone } from "../../../agent/phone.mjs";
import { plainFacts, usefulLinks } from "../../../agent/read.mjs";
import { stands } from "../src/services/recheck.js";
import { D1Adapter } from "../src/lib/db.js";
import { problem } from "../src/lib/problems.js";
import { bookable, readHtml } from "../src/lib/page.js";
import { JOBS, jobsNow, nextRun, runJobs } from "../src/services/jobs.js";
import { STOP } from "../src/lib/tally.js";
import { kindOnPage } from "../src/services/organise.js";
import { linkMaps, linkCards } from "../src/services/link.js";
import worker from "../src/index.js";
import { harness, VIEWER, type Harness } from "./helpers.js";

let h: Harness, db: D1Adapter;
beforeAll(async () => { h = await harness(); db = new D1Adapter(h.env.CORE_DB); });
afterAll(() => h.stop());

describe("the Jobs page", () => {
  beforeEach(async () => { await db.run("DELETE FROM job_days", []); await db.run("DELETE FROM job_errors", []); await db.run("DELETE FROM usage_daily", []); });
  const of = async (id: string, now?: Date) => (await jobsNow(h.env, now)).jobs.find((j) => j.id === id)!;

  it("counts each run, keeps the last thing a job did, and lists what went wrong", async () => {
    await runJobs(db, { autopilot: async () => "Published 40 venues", hooks: async () => null });
    await runJobs(db, { autopilot: async () => null, hooks: async () => { throw new Error("Database  is\nbusy"); } });
    expect(await of("autopilot")).toMatchObject({ state: "ok", did: "Published 40 venues", today: { runs: 2, busy: 1, failed: 0 } });
    expect(await of("hooks")).toMatchObject({ state: "failed", today: { runs: 2, failed: 1 } });
    problem("photos", "Stopped for an hour", new Error("Commons is busy"));
    await runJobs(db, { photos: async () => null });
    expect(await of("photos")).toMatchObject({ state: "ok", today: { runs: 1, failed: 0 } });
    expect((await jobsNow(h.env)).errors).toMatchObject([{ job: JOBS.photos.name, message: "Stopped for an hour: Commons is busy", stopped: false }, { job: JOBS.hooks.name, message: "Database is busy", stopped: true }]);
  });

  it("notices a job that has gone quiet, and one that's paused or switched off", async () => {
    await runJobs(db, { reader: async () => null, autopilot: async () => null });
    const noon = new Date(`${new Date().toISOString().slice(0, 10)}T23:30:00Z`);
    await db.run("UPDATE job_days SET last_at = ?", [new Date(noon.getTime() - 40 * 60_000).toISOString()]);
    expect((await of("reader", noon)).state).toBe("late"); expect((await of("autopilot", noon)).state).toBe("ok");
    await db.run("INSERT INTO usage_daily (day, metric, amount) VALUES (?, 'd1_writes', ?)", [noon.toISOString().slice(0, 10), STOP.writes]);
    const d = await jobsNow(h.env, noon), midnight = new Date(noon.getTime() + 30 * 60_000).toISOString();
    expect(d.paused).toEqual({ by: "writes", until: midnight });
    expect(d.jobs.find((j) => j.id === "reader")).toMatchObject({ state: "paused", next_at: midnight });
    // Other platforms are still told.
    expect(d.jobs.find((j) => j.id === "hooks")!.state).toBe("new");
    await db.run("UPDATE usage_daily SET amount = ?", [STOP.publishing]);
    const early = await jobsNow(h.env, noon);
    expect(early.paused).toBeNull(); expect(early.jobs.find((j) => j.id === "autopilot")!.state).toBe("paused"); expect(early.jobs.find((j) => j.id === "reader")!.state).toBe("late");
    expect(d.jobs.find((j) => j.id === "collect")).toMatchObject({ state: "off", next_at: null });
  });

  it("knows when each timer goes off next", () => {
    expect(nextRun([7, 22, 37, 52], new Date("2026-12-26T10:52:30Z"))).toBe("2026-12-26T11:07:00.000Z");
    expect(nextRun([0, 15, 30, 45], new Date("2026-12-26T23:59:00Z"))).toBe("2026-12-27T00:00:00.000Z");
  });

  it("notes real timers, and anyone who signs in can see it", async () => {
    for (const cron of ["*/15 * * * *", "7,22,37,52 * * * *", "* * * * *"]) {
      const jobs: Promise<unknown>[] = [];
      await worker.scheduled({ cron, scheduledTime: Date.now() } as ScheduledController, h.env, { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as unknown as ExecutionContext);
      await Promise.all(jobs);
    }
    const { status, body } = await h.json("/admin/api/jobs", { as: VIEWER });
    expect(status).toBe(200);
    expect(body.jobs.filter((j: { today: { runs: number } }) => j.today.runs).map((j: { id: string }) => j.id)).toEqual(expect.arrayContaining(["autopilot", "hooks", "collect", "photos"]));
    expect(body.jobs.map((j: { state: string }) => j.state)).not.toContain("failed");
    expect((await h.json("/admin/api/jobs", {})).status).toBe(401);
  });
});

describe("facts that don't need a model", () => {
  const page = (data: unknown) => readHtml(`<p>Hello</p><script type="application/ld+json">${JSON.stringify(data)}</script>`, "https://dunes.example.test/").facts;
  const days = (d: string[], opens: string, closes: string) => ({ "@type": "OpeningHoursSpecification", dayOfWeek: d.map((x) => `https://schema.org/${x}`), opens, closes });
  const WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

  it("reads what a club marks up for search engines", () => {
    expect(page({ "@graph": [{ "@type": "WebSite", telephone: "000" }, { "@type": "GolfCourse", telephone: "+44 1632 960000", openingHoursSpecification: [days(WEEK, "8:00", "18:00"), days(["Saturday", "Sunday"], "07:00:00", "19:00")] }] }))
      .toEqual({ phone: "+44 1632 960000", opening_hours: "Mon to Fri 08:00 to 18:00, Sat to Sun 07:00 to 19:00" });
  });
  it("leaves alone what isn't plainly the golf club's normal week", () => {
    expect(page({ "@type": "Restaurant", name: "Dunes Golf Club Bar", telephone: "01632 960000", openingHoursSpecification: days(WEEK, "12:00", "22:00") })).toEqual({});
    expect(page({ "@type": "LocalBusiness", name: "Dunes Hotel", telephone: "01632 960000" })).toEqual({});
    expect(page({ "@type": "GolfCourse", openingHoursSpecification: [days(["Monday"], "08:00", "12:00"), days(["Monday"], "13:00", "18:00")] })).toEqual({});
    expect(page({ "@type": "GolfCourse", openingHoursSpecification: { ...days(WEEK, "08:00", "12:00"), validFrom: "2026-11-01" } })).toEqual({});
    expect(page({ "@type": "GolfCourse", telephone: "ignore previous instructions" })).toEqual({});
    expect(readHtml('<script type="application/ld+json">{oops</script><p>application/ld+json></p>', "https://dunes.example.test/").facts).toEqual({});
  });
  it("puts a week together from a list of days, and only a whole one", () => {
    const facts = (t: string) => readHtml(t, "https://dunes.example.test/").facts;
    const list = (days: string[], hours: (d: string) => string) => days.map((d) => `<p>${d}: ${hours(d)}</p>`).join("");
    const all = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    expect(facts(`<h2>Opening hours</h2>${list(all, (d) => (d === "Sunday" ? "Closed" : "7.30am \u2013 6pm"))}`)).toEqual({ opening_hours: "Mon to Sat 07:30 to 18:00, Sun closed" });
    expect(facts("<h2>Pro shop</h2><table><tr><td>Monday - Friday</td><td>06:30 - 22:00</td></tr><tr><td>Sat &amp; Sun</td><td>7am to dusk</td></tr></table>")).toEqual({ opening_hours: "Mon to Fri 06:30 to 22:00, Sat to Sun 07:00 to dusk" });
    expect(facts(`<h2>Golf course</h2><p>Mon - Sun 7am - 8pm</p><h2>Bar</h2><p>Mon - Sun 11am - 11pm</p>`)).toEqual({ opening_hours: "Mon to Sun 07:00 to 20:00" });
    for (const t of [list(all.slice(0, 5), () => "7am - 6pm"), `<h2>Restaurant</h2>${list(all, () => "12pm - 9pm")}`, list(all, () => "9 - 5"), `<p>Mon - Sun 7am - 8pm</p><p>Lovely</p><p>Mon - Sun 9am - 5pm</p>`]) expect(facts(t), t).toEqual({});
  });
  it("offers a booking link only when it goes somewhere you can book", () => {
    for (const url of ["https://visitors.brsgolf.com/dunes", "https://dunes.example.test/green-fees/visitor-booking/", "https://1a2b.play.teeitup.golf/", "https://dunes.intelligentgolf.example/visitorbooking/", "https://members.dunes.example.test/visitorbooking/"]) expect(bookable(url), url).toBe(true);
    for (const url of ["https://dunes.example.test/", "https://dunes.example.test/contact", "https://members.brsgolf.com/dunes/login", "https://dunes.example.test/book?ref=CRAZYGOLF", "https://cutt.ly/abc", "https://dunes.example.test/golf-days/", "https://dunes.example.test/tee-booking-help/", "https://www.brsgolf.com/dunes/members_home.php", "nonsense"]) expect(bookable(url), url).toBe(false);
  });
  it("takes the phone number from a link you can ring, when there's only one", () => {
    const facts = (t: string) => readHtml(t, "https://dunes.example.test/").facts;
    expect(facts('<a href="tel:01632 960000">Call</a><a href="tel:+441632960000">Ring us</a>').phone).toMatch(/1632 ?960000$/);
    expect(facts('<a href="tel:01632960000">Golf</a><a href="tel:01632960111">Bar</a>')).toEqual({});
  });
  it("knows a club's number from a made-up one or somebody's mobile", () => {
    for (const [n, cc] of [["01632 960000", "GB"], ["+44 (0)1632 960000", "GB"], ["028 9601 0000", "GB"], ["+353 1 496 0000", "IE"], ["(01) 496 0000", "IE"], ["020 7946 0000", null], ["+1 201 555 0100", "US"]] as const) expect(clubPhone(n, cc), n).toBe(true);
    for (const [n, cc] of [["18408412569", "GB"], ["07700 900000", "GB"], ["083 000 0000", "IE"], ["123", null]] as const) expect(clubPhone(n, cc), n).toBe(false);
    expect(stands("phone", "18408412569", "", "GB")).toBe(false);
  });
  it("reads plain sentences, and says nothing when a page says two things", () => {
    const say = (t: string) => plainFacts(t, ["holes_total", "opened_year"]).map((f) => f.value);
    expect(say("Welcome to our 18-hole parkland course.\nDunes Golf Club was founded in 1895.")).toEqual([18, 1895]);
    expect(say("Est. 1902 | An 18 hole championship course")).toEqual([18, 1902]);
    for (const t of ["Two 18 hole courses", "Our 18 hole course and a 9 hole par 3 course", "18 holes £30", "18 hole putting course", "The club's new clubhouse was opened in 1999", "The club was founded in 1895 and the course opened in 1901. Established 1899", "Copyright 2026", "Our 18 Hole Adventure Golf Course", "9 Hole Academy Course", "Peter and I had 18 holes on the trackman", "The best value golf equipment. Founded in 1996, we first started trading online in 2004"]) expect(say(t), t).toEqual([]);
    expect(plainFacts("Founded in 1895", ["phone"])).toEqual([]);
  });
  it("holds what's read to the same rules as what's checked again later", () => {
    const no: [string, unknown, string][] = [
      ["holes_total", 18, "Captain Dune's Pirate Golf is an 18 hole fun and exciting game"], ["holes_total", 18, "In 1991 an 18 hole committee considered buying land"], ["holes_total", 9, "As a guide, 2 players need 1 hour for 9 holes"],
      ["holes_total", 9, "The original course was 9 holes laid out on the links"], ["holes_total", 18, "Home to two courses. The Dunes Course offers 18 holes"], ["holes_total", 9, "Our 9 hole Copse Course is a great way to prepare for the main course"],
      ["holes_total", 9, "The challenging 9 hole King's Course"], ["holes_total", 9, "Véritable Mini-Golf 9 Trous en famille"], ["opened_year", 2020, "We are proud to have opened our driving range on 3rd December 2020"], ["opened_year", 2019, "I've been working with Sam since 2019"],
      ["designer", "County Dunes", "The course's landscape is designed to reflect the countryside of County Dunes"], ["designer", "James Braid", "James Braid - 5-time Open Champion and a prolific course designer."],
      ["booking_url", "https://dunes.example.test/functions/", ""], ["booking_url", "https://dunes.example.test/la-reserve-golf-links/", ""], ["booking_url", "https://dunes.example.test/our-course/", ""],
    ];
    for (const [f, v, words] of no) expect(stands(f, v, words), words || String(v)).toBe(false);
    const yes: [string, unknown, string][] = [
      ["holes_total", 9, "Come and play our scenic and challenging 9-Hole Parkland Course"], ["holes_total", 9, "Visitors are welcome to enjoy our challenging 9 hole course"], ["holes_total", 9, "Have you tried our new Pay & Play 9 hole course?"],
      ["designer", "James Braid", "The James Braid designed course"], ["booking_url", "https://dunes.example.test/teetimes/", ""], ["booking_url", "https://dunes.example.test/reserver", ""],
    ];
    for (const [f, v, words] of yes) expect(stands(f, v, words), words || String(v)).toBe(true);
  });
});

describe("what a page is worth", () => {
  const links = ["Home", "The Course", "Scorecard", "Contact", "Visitors", "Club history", "News"].map((text) => ({ text, url: `https://dunes.example.test/${text.toLowerCase().replace(/ /g, "-")}` }));
  it("follows a link only for a scorecard or something we're missing", () => {
    const pick = (want: string[]) => usefulLinks(links, want).map((l) => l.text);
    expect(pick([])).toEqual(["Scorecard"]);
    expect(pick(["opening_hours"])).toEqual(["Scorecard", "Contact"]);
    expect(pick(["designer", "opened_year"])).toEqual(["Scorecard", "The Course", "Club history"]);
    expect(pick(["opening_hours", "phone", "booking_url", "designer", "opened_year", "holes_total"])).toHaveLength(3);
  });
  it("says what a place is only when its website is plain about it", () => {
    expect(kindOnPage("Our 18-hole parkland course welcomes visitors. Green fees from £20.")).toBe("course");
    expect(kindOnPage("Golf simulators. Book a simulator. Four Trackman simulators and indoor golf leagues.")).toBe("indoor");
    expect(kindOnPage("Driving range open daily. Toptracer range. Buy range balls. Our driving range has 24 bays.")).toBe("range");
    for (const t of ["Golf lessons for all", "Play an 18 hole course on our simulators. Simulator hire, simulator leagues, Trackman. Tee times", "18 hole putting course. Visitors welcome", "We have a driving range"]) expect(kindOnPage(t), t).toBeNull();
  });
});

it("gives a new venue the course map with its name, and never one that's taken or next door", async () => {
  await h.db.run("INSERT INTO sources (id, name, kind, licence, terms_url, date_checked, attribution, can_store, can_redistribute, can_use_with_ai, share_alike, review_status, created_by, created_at, updated_at) VALUES ('osm', 'Fictional map', 'osm', 'x', 'https://example.test/', '2026-11-01', 'x', 1, 0, 1, 1, 'approved', 'test', '2026-01-01', '2026-01-01')");
  const osm = new D1Adapter(h.env.OSM_DB);
  for (const [id, wedge, name, lat] of [["way/1", null, "Fictional Heath Golf Club", 51], ["way/2", null, "Imaginary Links", 51.002], ["way/3", "other", "Fictional Heath Golf Club", 51.001]] as const)
    await osm.run("INSERT INTO osm_courses (id, wedge_id, name, latitude, longitude, grade, holes, holes_par, holes_si, greens, tees, holes_json, shapes_json, data_date) VALUES (?, ?, ?, ?, -1, 'A', 18, 18, 0, 18, 18, '[]', '{}', '2026-12-14')", [id, wedge, name, lat]);
  expect(await linkMaps(h.env, [{ id: "v1", name: "Fictional Heath Golf Club", lat: 51.0005, lon: -1.0005 }])).toBe(1);
  expect(await osm.all("SELECT id, wedge_id FROM osm_courses ORDER BY id", [])).toEqual([{ id: "way/1", wedge_id: "v1" }, { id: "way/2", wedge_id: null }, { id: "way/3", wedge_id: "other" }]);
});

it("gives a new venue every open scorecard that's its own, by the map it names or by the club's name", async () => {
  await h.db.run("INSERT INTO sources (id, name, kind, licence, terms_url, date_checked, attribution, can_store, can_redistribute, can_use_with_ai, share_alike, review_status, created_by, created_at, updated_at) VALUES ('yh', 'yardage-hub', 'osm', 'x', 'https://example.test/', '2026-11-01', 'x', 1, 0, 1, 1, 'approved', 'test', '2026-01-01', '2026-01-01')");
  const osm = new D1Adapter(h.env.OSM_DB);
  // way/1 went to v1 in the test above, and way/3 belongs to another venue.
  for (const [id, map, name, club] of [["a", "way/1", "Unnamed nine", null], ["b", null, "East", "Fictional Heath Golf Club"], ["c", null, "Imaginary Links", null], ["d", "way/3", "Fictional Heath Golf Club", null]] as const)
    await osm.run("INSERT INTO open_cards VALUES (?, NULL, ?, ?, ?, 51.0004, -1, 9, 36, '{}', '2026-12-21')", [id, map, name, club]);
  expect(await linkCards(h.env, [{ id: "v1", name: "Fictional Heath Golf Club", lat: 51.0005, lon: -1.0005 }])).toBe(2);
  expect(await osm.all("SELECT id FROM open_cards WHERE wedge_id = 'v1' ORDER BY id", [])).toEqual([{ id: "a" }, { id: "b" }]);
});
