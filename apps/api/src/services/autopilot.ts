/**
 * One switch that lets the hub press its own safe buttons. Off until an admin turns it on.
 *
 * On, it publishes waiting venue lists, facts read from a club's own website that fill a gap, what each
 * venue is, and matched requests. It never approves a source, picks between two answers, changes a value
 * someone already published, or takes a doubtful match. Those always wait for a person. The switch acts here, in
 * the hub: an AI agent's key still can't approve or publish anything.
 */
import type { Env } from "../env.js";
import type { SqlDb } from "../lib/db.js";
import { HttpError } from "../lib/errors.js";
import { nowIso } from "../lib/ids.js";
import { AuditRepo } from "../repo/audit.js";
import { publishNextPart } from "./imports.js";
import { linkProvider } from "./link.js";
import { claimsFor, currentValue, getProposal, headSnapshot } from "./proposals.js";
import { publishProposal } from "./publish.js";
import { acceptSuggestions } from "./requests.js";

const KEY = "autopilot";
export const PILOT = "autopilot";
/** New venues a day, so publishing stays inside the free plan's daily writes. */
const DAILY = 3500;
export interface Autopilot { on: boolean; by: string | null; at: string | null }

export async function autopilot(db: SqlDb): Promise<Autopilot> {
  const r = await db.first<{ json: string }>("SELECT json FROM kept_answers WHERE k = ?", [KEY]);
  return r ? (JSON.parse(r.json) as Autopilot) : { on: false, by: null, at: null };
}

export async function setAutopilot(db: SqlDb, by: string, on: boolean): Promise<Autopilot> {
  const now = nowIso(), a: Autopilot = { on, by, at: now };
  await db.run("INSERT INTO kept_answers (k, json, at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET json = excluded.json, at = excluded.at", [KEY, JSON.stringify(a), now]);
  await new AuditRepo(db).log(by, on ? "autopilot.on" : "autopilot.off", "settings", KEY, {});
  return a;
}

/** Publishes a proposal if it only fills gaps in something we already hold, and nothing about it needs a decision. */
export async function publishIfSafe(db: SqlDb, id: string): Promise<boolean> {
  const p = await getProposal(db, id);
  const claims = await claimsFor(db, id);
  const known = p.root_type === "venue" ? p.root_id : (await db.first<{ venue_id: string }>("SELECT venue_id FROM courses WHERE id = ?", [p.root_id]))?.venue_id;
  if (!known || !(await db.first("SELECT 1 FROM venues WHERE id = ? AND status = 'published'", [known]))) return false;
  const live = (await headSnapshot(db, p.root_type, p.root_id))?.snapshot ?? null;
  if (claims.some((c) => { const now = currentValue(live, c); return now && now.value !== null && now.value !== JSON.parse(c.value_json); })) return false;
  // Anything it would have to give a reason for, or choose between, is refused here and stays in Review.
  try { await publishProposal(db, PILOT, id, { approveAll: true, warningAcks: [], note: "Filled a gap by itself" }); return true; } catch (e) { if (e instanceof HttpError) return false; throw e; }
}

/** One part of a waiting list a turn, then anything the AI has sorted since. */
export async function autopilotTurn(env: Env, db: SqlDb): Promise<void> {
  if (!(await autopilot(db)).on) return;
  // Calling one course part of another hides it, so a person decides that.
  await db.run("UPDATE venue_sorts SET accepted_by = ?, accepted_at = ? WHERE accepted_at IS NULL AND NOT (kind = 'course' AND part_of IS NOT NULL) AND kind IN ('course','range','indoor','mini_golf','shop_or_lessons','other')", [PILOT, nowIso()]);
  if (await db.first("SELECT 1 FROM course_requests WHERE found = 'maybe' AND decided_by IS NULL AND ai_venue_id IS NOT NULL LIMIT 1")) await acceptSuggestions(db, PILOT);
  // A venue's id starts with when it was made, so today's can be counted without reading the rest.
  const midnight = Date.parse(nowIso().slice(0, 10)).toString(16).padStart(12, "0");
  const today = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM venues WHERE id >= ?", [`${midnight.slice(0, 8)}-${midnight.slice(8)}`]);
  if (today!.n >= DAILY) return;
  const next = await db.first<{ id: string }>("SELECT b.id FROM import_batches b JOIN sources s ON s.id = b.source_id WHERE b.state IN ('needs_review','publishing') AND s.review_status = 'approved' AND s.can_store = 1 ORDER BY b.state = 'publishing' DESC, b.created_at, b.id LIMIT 1");
  if (next) await publishNextPart(db, PILOT, next.id, (v) => linkProvider(env, v));
}
