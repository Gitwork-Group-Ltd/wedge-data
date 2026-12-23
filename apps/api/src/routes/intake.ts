/** Where other platforms send notes and course requests. An intake key writes to one shelf and can't read anything. */
import { Hono } from "hono";
import { requireToken } from "../auth/middleware.js";
import { type AppBindings } from "../env.js";
import { jsonBody, str } from "../lib/body.js";
import { D1Adapter } from "../lib/db.js";
import { badRequest, forbidden } from "../lib/errors.js";
import { nowIso, sha256Hex, uuidv7 } from "../lib/ids.js";
import { normaliseName } from "../lib/normalise.js";
import { countryOf } from "@hub/schema";
import { addNotes, brainDb } from "../services/brain.js";

export const intake = new Hono<AppBindings>();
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
    const name = typeof r?.name === "string" ? r.name.replace(/\s+/g, " ").trim() : "";
    const n = normaliseName(name);
    const count = r?.count ?? 1;
    // Something with an @, a link or a sentence in it isn't a course name.
    if (!n || name.length > 100 || /[@]|https?:|\d{7,}/.test(name) || !Number.isInteger(count) || (count as number) < 1) { left_out++; continue; }
    const country = typeof r.country === "string" ? countryOf(r.country) : null;
    rows.push({ id: uuidv7(), ref: await sha256Hex(`${n}|${country ?? ""}`), name, n, country, count });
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
