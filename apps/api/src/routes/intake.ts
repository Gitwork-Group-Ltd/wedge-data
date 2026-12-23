/** Where other platforms send notes, course requests and scorecards. An intake key writes to one shelf and can't read anything. */
import { Hono } from "hono";
import { requireToken } from "../auth/middleware.js";
import { actorId, fixtureFilter, type AppBindings } from "../env.js";
import { jsonBody, str } from "../lib/body.js";
import { D1Adapter } from "../lib/db.js";
import { badRequest, forbidden } from "../lib/errors.js";
import { nowIso, uuidv7 } from "../lib/ids.js";
import { intakeSpec } from "../openapi.js";
import { addNotes, brainDb } from "../services/brain.js";
import { addScorecard } from "../services/cards.js";
import { cleanRequest } from "../services/requests.js";

export const intake = new Hono<AppBindings>();
intake.get("/openapi.json", (c) => c.json(intakeSpec));

/** A scorecard, one at a time. Its key comes from a connection under Integrations, so it's tied to a source someone approved. */
intake.post("/scorecards", requireToken(["pipeline"]), async (c) => {
  const me = c.var.actor;
  if (me.kind !== "token" || !me.sourceId || !me.integrationId) throw forbidden("This key isn't tied to a source. Create one under Integrations, for something that sends data to us.");
  const r = await addScorecard(c.env, new D1Adapter(c.env.CORE_DB), { actor: actorId(me), sourceId: me.sourceId, integrationId: me.integrationId }, await jsonBody(c, 100_000), fixtureFilter(c.env, "v"));
  return c.json(r, r.status === "new" ? 201 : 200);
});

intake.use("*", requireToken(["intake"]));

intake.post("/notes", async (c) => {
  const me = c.var.actor;
  const shelf = me.kind === "token" ? me.shelf : null;
  if (!shelf) throw forbidden("This key isn't tied to a place to put notes. Create one under Connect.");
  const b = await jsonBody(c, 4_000_000);
  return c.json(await addNotes(brainDb(c.env), { id: shelf, name: str(b, "name", { max: 60 }) ?? "", about: str(b, "about", { max: 200 }) ?? "" }, b.notes));
});

/**
 * Courses people have asked for. Only a name, a country and how many times: anything else sent is
 * dropped here, so names and emails never reach the database. Send running totals, not extras.
 */
intake.post("/course-requests", async (c) => {
  const b = await jsonBody(c, 1_000_000);
  const list = b.requests;
  if (!Array.isArray(list) || !list.length || list.length > 200) throw badRequest("invalid_field", "Send between 1 and 200 requests at a time");
  let left_out = 0;
  const rows = [];
  for (const r of list as Record<string, unknown>[]) {
    const c = await cleanRequest(r);
    if (c) rows.push({ id: uuidv7(), ...c }); else left_out++;
  }
  const g = (k: string) => `json_extract(value,'$.${k}')`;
  const now = nowIso();
  if (rows.length) await new D1Adapter(c.env.CORE_DB).run(
    `INSERT INTO course_requests (id, external_ref, requested_name, normalised_name, country_code, demand_count, last_requested_at, created_at, updated_at)
     SELECT ${["id", "ref", "name", "n", "country", "count"].map(g).join(", ")}, ?, ?, ? FROM json_each(?) WHERE true
     ON CONFLICT(external_ref) DO UPDATE SET demand_count = excluded.demand_count, last_requested_at = excluded.last_requested_at, updated_at = excluded.updated_at WHERE excluded.demand_count > course_requests.demand_count`,
    [now, now, now, JSON.stringify(rows)],
  );
  return c.json({ received: list.length, kept: rows.length, left_out });
});
