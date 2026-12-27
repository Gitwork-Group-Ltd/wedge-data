/**
 * Reading got stricter, so what was read before is held to the same rules. A fact that wouldn't be accepted now
 * comes off the venue, and the club's website goes back on the reading list to be read properly.
 */
import { standsAbroad } from "../../../../agent/abroad.mjs";
import { clubPhone } from "../../../../agent/phone.mjs";
import { designerIn, holesIn, wholeWeek, yearIn } from "../../../../agent/read.mjs";
import { bookable } from "../lib/page.js";
import type { SqlDb } from "../lib/db.js";
import { nowIso } from "../lib/ids.js";
import { withdraw } from "./publish.js";

/** Goes up by one whenever the checks in agent/read.mjs change. */
const RULES = 4;
const KEY = "reader:rules", TAKE = 25, FIX = 3;

/** Whether today's rules would still accept a fact, going by the words it was read from. */
export function stands(field: string, value: unknown, words: string, country: string | null = null): boolean {
  if (field === "phone") return clubPhone(value, country);
  if (field === "opening_hours") return wholeWeek(String(value));
  if (field === "designer") return designerIn(words, String(value))?.value === value;
  if (field === "opened_year") return yearIn(words, Number(value)) || standsAbroad(field, Number(value), words);
  if (field === "booking_url") return bookable(String(value));
  return field !== "holes_total" || holesIn(words, Number(value)) || standsAbroad(field, Number(value), words);
}

/** A few at a time. Null once everything has been checked against the current rules. */
export async function recheckFacts(db: SqlDb, actor: string): Promise<string | null> {
  const kept = await db.first<{ json: string }>("SELECT json FROM kept_answers WHERE k = ?", [KEY]);
  const at = kept ? (JSON.parse(kept.json) as { rules: number; after: string; done: boolean }) : null;
  const after = at?.rules === RULES ? at.after : "";
  if (at?.rules === RULES && at.done) return null;
  const batch = await db.all<{ id: string }>("SELECT id FROM proposals WHERE id > ? AND created_via = 'agent' AND state = 'approved' ORDER BY id LIMIT ?", [after, TAKE]);
  const claims = await db.all<{ id: string; proposal_id: string; entity_id: string; field: string; value_json: string; evidence: string; country: string | null }>(
    `SELECT id, proposal_id, entity_id, field, value_json, evidence, (SELECT country_code FROM venues v WHERE v.id = entity_id) AS country FROM claims WHERE proposal_id IN (SELECT value FROM json_each(?)) AND entity_type = 'venue' AND status = 'approved'
       AND field IN ('designer','opened_year','holes_total','opening_hours','booking_url','phone') AND evidence IS NOT NULL ORDER BY proposal_id`, [JSON.stringify(batch.map((b) => b.id))]);
  const wrong = claims.filter((c) => !stands(c.field, JSON.parse(c.value_json), c.evidence, c.country));
  const venues = [...new Set(wrong.map((c) => c.entity_id))].slice(0, FIX);
  for (const v of venues) await withdraw(db, actor, v, wrong.filter((c) => c.entity_id === v), "Read before the checks were tightened, and doesn't pass them now");
  if (venues.length) await db.run(
    "UPDATE work_items SET state = 'queued', attempts = 0, content_hash = NULL, updated_at = ? WHERE state IN ('done','nothing') AND parent_id IS NULL AND venue_id IN (SELECT value FROM json_each(?))", [nowIso(), JSON.stringify(venues)]);
  // Anything still wrong in this batch is found again next time, because what's fixed is no longer approved.
  const finished = new Set(wrong.map((c) => c.entity_id)).size <= FIX;
  const next = { rules: RULES, after: finished ? (batch.at(-1)?.id ?? after) : after, done: finished && batch.length < TAKE };
  await db.run("INSERT INTO kept_answers (k, json, at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET json = excluded.json, at = excluded.at", [KEY, JSON.stringify(next), nowIso()]);
  return venues.length ? `Took wrong facts off ${venues.length} ${venues.length === 1 ? "venue" : "venues"}, to be read again` : "Checked facts read earlier against the current rules";
}
