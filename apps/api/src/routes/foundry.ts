/**
 * The routes Foundry's Golf Data console already calls, answered by this hub. Pointing Foundry's
 * WEDGE_COURSE_API_URL here, with a read key as the password, moves it over with no code change.
 * It serves counts and the approved course list only: figures about a provider's data, never the data.
 */
import { Hono } from "hono";
import { requireToken } from "../auth/middleware.js";
import type { AppBindings } from "../env.js";
import { jsonBody, str } from "../lib/body.js";
import { D1Adapter } from "../lib/db.js";
import { unauthorised } from "../lib/errors.js";
import { TokensRepo } from "../repo/tokens.js";
import { licensedTotals, osmTotals } from "../services/layered.js";
import { v1 } from "./v1.js";

export const foundry = new Hono<AppBindings>();

/** Foundry signs in for a token first. The password is the hub key, handed back as the token. */
foundry.post("/auth/token/", async (c) => {
  const key = str(await jsonBody(c), "password", { required: true, max: 200 })!;
  const t = await new TokensRepo(new D1Adapter(c.env.CORE_DB)).verify(key);
  if (!t || t.scope !== "read_api") throw unauthorised("That key is wrong, revoked or not an API key");
  return c.json({ access: key });
});
foundry.use("*", requireToken(["read_api"]));

foundry.get("/stats/", async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const [own, countries, osm, lic] = await Promise.all([
    db.first<{ courses: number; venues: number }>("SELECT (SELECT COUNT(*) FROM courses WHERE status = 'published') AS courses, (SELECT COUNT(*) FROM venues WHERE status = 'published') AS venues"),
    db.all<{ country: string; count: number }>("SELECT country_code AS country, COUNT(*) AS count FROM venues WHERE status = 'published' GROUP BY country_code ORDER BY count DESC"),
    osmTotals(c.env), licensedTotals(c.env),
  ]);
  const courses = own!.courses + (lic.courses ?? 0);
  return c.json({
    courses, clubs: Math.max(own!.venues, lic.clubs ?? 0), with_gps: osm.courses ?? 0, gps_points: osm.greens ?? 0, holes: osm.holes ?? 0, tees: 0, countries: countries.length,
    missing_gps: Math.max(0, courses - (osm.courses ?? 0)), missing_tees: Math.max(0, courses - (lic.cards ?? 0)), with_image: 0, with_description: 0, with_architect: 0, with_year: 0, with_rating: lic.cards ?? 0, complete: lic.cards ?? 0,
    by_country: countries.map((x) => ({ ...x, gps: 0 })), hole_distribution: {},
  });
});

foundry.get("/sources/", async (c) => {
  const [osm, lic, own] = await Promise.all([osmTotals(c.env), licensedTotals(c.env), new D1Adapter(c.env.CORE_DB).first<{ n: number }>("SELECT COUNT(*) AS n FROM venues WHERE status = 'published'")]);
  return c.json({ "golfapi.io": lic.courses ?? 0, openstreetmap: osm.courses ?? 0, wedge: own!.n, _total: (lic.courses ?? 0) || own!.n });
});

foundry.get("/activity/", async (c) =>
  c.json(await new D1Adapter(c.env.CORE_DB).all(
    `SELECT ROW_NUMBER() OVER (ORDER BY b.created_at) AS id, s.name AS source, 'import' AS event_type, b.published + b.linked + b.changed AS records_affected, b.held AS skipped, 0 AS errors, 'person' AS triggered_by, b.created_at
     FROM import_batches b JOIN sources s ON s.id = b.source_id WHERE b.state IN ('done','publishing') ORDER BY b.created_at DESC LIMIT 20`,
  )));
foundry.get("/cron-status/", (c) => c.json({}));

foundry.get("/courses/", async (c) => {
  const r = await v1.request("/courses?limit=20", { headers: { authorization: c.req.header("authorization")! } }, c.env);
  const { data } = (await r.json()) as { data: unknown[] };
  return c.json({ count: data.length, next: null, previous: null, results: data });
});
foundry.post("/jobs/run/", (c) => c.json({ detail: "Start this from the Golf Data Hub, under Integrations" }, 409));
