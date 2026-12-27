/**
 * One switch that lets the hub press its own safe buttons. On unless an admin turns it off.
 *
 * On, it publishes waiting venue lists, anything in Review that passed every check, what each
 * venue is, matched requests, and what the AI decided about the rest: which of two answers to use, or whether a
 * new value should replace a live one. Nobody is asked about what's left. It stays as it is until something new
 * turns up. It never approves a source, renames or moves a live venue, or publishes what we have no right to.
 * The switch acts here, in the hub: an AI agent's key still can't approve or publish anything.
 */
import type { Env } from "../env.js";
import type { SqlDb } from "../lib/db.js";
import { HttpError } from "../lib/errors.js";
import { firstIdOf, nowIso } from "../lib/ids.js";
import { AuditRepo } from "../repo/audit.js";
import { PART_SIZE, publishNextPart } from "./imports.js";
import { linkNew } from "./link.js";
import { publishProposal } from "./publish.js";
import { acceptSuggestions } from "./requests.js";
import { mergeTwins } from "./twins.js";
import { acceptAdvice, passes, PUBLISHABLE, sortWaiting } from "./triage.js";

const KEY = "autopilot";
export const PILOT = "autopilot";
/** New venues a day. Each costs 17 writes to publish (measured), and the free plan allows 100,000 a day for everything. */
export const venuesADay = (env: Env) => Math.max(0, Number(env.VENUES_A_DAY ?? 4500) || 0);
/** It runs 96 times a day, and a part of a list holds up to 40. At least two, because many lists only add facts to venues we have, and those don't count towards the day. */
const partsATurn = (env: Env) => Math.min(20, Math.max(2, Math.ceil(venuesADay(env) / (96 * PART_SIZE))));
/** Decisions of the AI's it acts on in a day, so a bad day is small enough to undo. */
const DECISIONS = 100;
export interface Autopilot { on: boolean; by: string | null; at: string | null }

export async function autopilot(db: SqlDb): Promise<Autopilot> {
  const r = await db.first<{ json: string }>("SELECT json FROM kept_answers WHERE k = ?", [KEY]);
  return r ? (JSON.parse(r.json) as Autopilot) : { on: true, by: null, at: null };
}

export async function setAutopilot(db: SqlDb, by: string, on: boolean): Promise<Autopilot> {
  const now = nowIso(), a: Autopilot = { on, by, at: now };
  await db.run("INSERT INTO kept_answers (k, json, at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET json = excluded.json, at = excluded.at", [KEY, JSON.stringify(a), now]);
  await new AuditRepo(db).log(by, on ? "autopilot.on" : "autopilot.off", "settings", KEY, {});
  return a;
}

/** Publishes a proposal if every check passes, looked at afresh. */
export async function publishIfSafe(env: Env, db: SqlDb, id: string): Promise<boolean> {
  if (!(await passes(env, db, id))) return false;
  // Anything it would have to give a reason for, or choose between, is refused here and stays in Review.
  try { await publishProposal(db, PILOT, id, { approveAll: true, warningAcks: [], note: "Passed every check" }); return true; } catch (e) { if (e instanceof HttpError) return false; throw e; }
}

/** Something from Review or one part of a waiting list a turn, then anything the AI has sorted since. */
export async function autopilotTurn(env: Env, db: SqlDb): Promise<string | null> {
  if (!(await autopilot(db)).on) return null;
  // Calling one course part of another hides it, so a person decides that.
  await db.run("UPDATE venue_sorts SET accepted_by = ?, accepted_at = ? WHERE accepted_at IS NULL AND NOT (kind = 'course' AND part_of IS NOT NULL) AND kind IN ('course','range','indoor','mini_golf','shop_or_lessons','other')", [PILOT, nowIso()]);
  // A name like "Golf Centre" doesn't say whether there's a course. Its own website saying how many holes it has does.
  await db.run("UPDATE venue_sorts SET kind = 'course', accepted_by = ?, accepted_at = ? WHERE kind = 'unsure' AND accepted_at IS NULL AND part_of IS NULL AND (SELECT holes_total FROM venues v WHERE v.id = venue_id) >= 9", [PILOT, nowIso()]);
  if (await db.first("SELECT 1 FROM course_requests WHERE found = 'maybe' AND decided_by IS NULL AND ai_venue_id IS NOT NULL LIMIT 1")) await acceptSuggestions(db, PILOT);
  await sortWaiting(env, db);
  const twins = await mergeTwins(env, db, PILOT);
  if (twins) return `Merged ${twins} second ${twins === 1 ? "listing" : "listings"} of clubs we already have`;
  for (const { id } of await db.all<{ id: string }>(`SELECT p.id FROM review_sorts t CROSS JOIN proposals p ON p.id = t.proposal_id WHERE p.state = 'needs_review' AND t.pile = 'ready' AND ${PUBLISHABLE} ORDER BY p.created_at, p.id LIMIT 5`)) if (await publishIfSafe(env, db, id)) return "Published a change that passed every check";
  if (await decideNext(db)) return "Acted on something the AI was sure of";
  return publishParts(env, db, partsATurn(env));
}

const WAITING = "FROM import_batches b JOIN sources s ON s.id = b.source_id WHERE b.state IN ('needs_review','publishing') AND s.review_status = 'approved' AND s.can_store = 1";

/** Whether a list with new venues is waiting, and today has room for them. Lists marked 1 only add facts to venues we have. */
export async function venuesWaiting(env: Env, db: SqlDb): Promise<boolean> {
  if (!(await db.first(`SELECT 1 AS x ${WAITING} AND b.go_first <> 1 LIMIT 1`)) || !(await autopilot(db)).on) return false;
  return !(await fullToday(env, db));
}

/**
 * Whether today has had its new venues. A venue's id starts with when it was made, so today's can be counted without
 * reading the rest. That's still thousands of rows and this is asked every minute, so the answer is kept once it's yes.
 */
async function fullToday(env: Env, db: SqlDb): Promise<boolean> {
  const day = nowIso().slice(0, 10), most = venuesADay(env), full = JSON.stringify({ day, most });
  if ((await db.first<{ json: string }>("SELECT json FROM kept_answers WHERE k = 'venues_full'"))?.json === full) return true;
  if ((await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM venues WHERE id >= ?", [firstIdOf(day)]))!.n < most) return false;
  await db.run("INSERT INTO kept_answers (k, json, at) VALUES ('venues_full', ?, ?) ON CONFLICT(k) DO UPDATE SET json = excluded.json, at = excluded.at", [full, nowIso()]);
  return true;
}

/** The next parts of the lists that are waiting. */
export async function publishParts(env: Env, db: SqlDb, parts: number): Promise<string | null> {
  let done = 0, better = 0;
  const many = (n: number) => `${n} ${n === 1 ? "venue" : "venues"}`;
  const said = () => (done ? `Published ${many(done)}` : better ? `Added facts to ${many(better)}` : null);
  for (let n = 0; n < parts; n++) {
    if (await fullToday(env, db)) return said() ?? (n ? null : "Today's venues are all published. More tomorrow.");
    const next = await db.first<{ id: string; published: number; changed: number }>(`SELECT b.id, b.published, b.changed ${WAITING} ORDER BY b.go_first DESC, b.state = 'publishing' DESC, b.created_at, b.id LIMIT 1`);
    if (!next) return said() ?? ((await lookAgain(db)) ? "Checking the fact lists again, now there are more venues to add to" : null);
    const now = await publishNextPart(db, PILOT, next.id, (v) => linkNew(env, v));
    done += now.published - next.published;
    better += now.changed - next.changed;
  }
  return said();
}

/** A list that only adds to venues we have goes first, so some of its venues aren't here yet. It gets one more look at the end. */
async function lookAgain(db: SqlDb): Promise<boolean> {
  const again = "SELECT id FROM import_batches WHERE go_first = 1 AND state = 'done'";
  const { changes } = await db.run(`UPDATE import_parts SET done = 0 WHERE batch_id IN (${again}) AND rows_json LIKE '%"only_known":true%'`);
  await db.run(`UPDATE import_batches SET go_first = 0, held = 0, state = CASE WHEN EXISTS (SELECT 1 FROM import_parts p WHERE p.batch_id = import_batches.id AND p.done = 0) THEN 'publishing' ELSE 'done' END WHERE id IN (${again})`);
  return !!changes;
}

/** Does what the AI decided about one change it was sure of. */
async function decideNext(db: SqlDb): Promise<boolean> {
  const spent = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE id >= ? AND actor = ? AND action = 'review.suggestion_accepted'", [firstIdOf(nowIso().slice(0, 10)), PILOT]);
  if (spent!.n >= DECISIONS) return false;
  const next = await db.all<{ id: string; advised_at: string }>(`SELECT p.id, t.advised_at FROM review_sorts t CROSS JOIN proposals p ON p.id = t.proposal_id WHERE p.state = 'needs_review' AND t.pile = 'look'
    AND json_extract(t.advice_json, '$.verdict') IN ('publish','reject') AND t.reasons_json NOT LIKE '%"kind":"identity"%' AND ${PUBLISHABLE} ORDER BY t.advised_at, p.id LIMIT 5`);
  for (const { id, advised_at } of next) {
    try { await acceptAdvice(db, PILOT, id, advised_at); return true; } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      if (e.code === "moved_on") continue;
      // The publish checks said no. Leave it as it is, and say why, instead of trying again all day.
      await db.run("UPDATE review_sorts SET advice_json = ? WHERE proposal_id = ?", [JSON.stringify({ verdict: "unsure", why: e.message.slice(0, 240), drop: [], picks: [] }), id]);
    }
  }
  return false;
}
