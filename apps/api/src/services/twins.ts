/**
 * One club, listed twice. Map companies often hold a second copy of a club with its pin in the wrong town.
 * Once a day the hub looks for two courses in one country with the same telling words in their names and the
 * same phone number, and keeps the fuller one. The other is put out of sight, not deleted: its Wedge ID leads
 * to the one that stays, and restoring a version from its history brings it back for good.
 */
import { distanceM, keyWords } from "@hub/matching";
import type { Env } from "../env.js";
import { D1Adapter, type SqlDb } from "../lib/db.js";
import { nowIso } from "../lib/ids.js";
import { problem } from "../lib/problems.js";
import { auditStmt } from "../repo/audit.js";
import { allowed } from "./layered.js";
import { plainCourse } from "./organise.js";

const DAY = "twins";
/** Enough for a new list's worth, and few enough to look through if it ever goes wrong. */
const A_DAY = 50;
/** More places than this with one number is a chain with one switchboard. */
const CHAIN = 3;
const FAR_M = 100_000;
const FULLER = ["region", "locality", "address", "postcode", "website", "opening_hours", "holes_total", "designer", "opened_year", "booking_url", "english_name", "driving_range"] as const;
export interface Listing { id: string; name: string; phone: string; country_code: string; latitude: number; longitude: number; courses: number; was: number; [field: string]: unknown }

const words = (name: string) => [...new Set(keyWords(name))].sort().join(" ");
/** Which listings are second copies, and of what. */
export function twinsIn(all: Listing[]): { drop: Listing; keep: Listing }[] {
  const groups = new Map<string, Listing[]>(), out: { drop: Listing; keep: Listing }[] = [];
  for (const v of all) groups.set(`${v.country_code} ${v.phone}`, [...(groups.get(`${v.country_code} ${v.phone}`) ?? []), v]);
  const held = (v: Listing) => FULLER.filter((f) => v[f] !== null && v[f] !== undefined).length;
  for (const g of groups.values()) {
    if (g.length > CHAIN) continue;
    const order = g.filter((v) => plainCourse(v.name)).sort((a, b) => b.courses - a.courses || held(b) - held(a) || (a.id < b.id ? -1 : 1));
    const kept: Listing[] = [];
    for (const v of order) {
      const keep = kept.find((k) => words(k.name) === words(v.name) && distanceM({ lat: k.latitude, lon: k.longitude }, { lat: v.latitude, lon: v.longitude }) <= FAR_M);
      // One with a scorecard of its own, or that somebody has already brought back, is left alone.
      if (keep && !v.courses && !v.was) out.push({ drop: v, keep }); else kept.push(v);
    }
  }
  return out;
}

async function merge(env: Env, db: SqlDb, by: string, drop: Listing, keep: Listing): Promise<void> {
  const now = nowIso(), km = Math.round(distanceM({ lat: drop.latitude, lon: drop.longitude }, { lat: keep.latitude, lon: keep.longitude }) / 1000);
  await db.batch([
    // No search name, so it drops out of every search as well.
    { sql: "UPDATE venues SET status = 'retired', merged_into = ?, normalised_name = NULL, updated_at = ? WHERE id = ? AND status = 'published'", params: [keep.id, now, drop.id] },
    { sql: "UPDATE venues SET merged_into = ? WHERE merged_into = ?", params: [keep.id, drop.id] },
    { sql: "DELETE FROM published_heads WHERE root_type = 'venue' AND root_id = ?", params: [drop.id] },
    { sql: "DELETE FROM venue_sorts WHERE venue_id = ?", params: [drop.id] },
    { sql: "UPDATE course_requests SET venue_id = ? WHERE venue_id = ?", params: [keep.id, drop.id] },
    { sql: "UPDATE work_items SET state = 'nothing', detail = 'A second listing of a club we already have' WHERE venue_id = ? AND state = 'queued'", params: [drop.id] },
    { sql: "UPDATE claims SET status = 'rejected', reviewed_by = ?, reviewed_at = ?, review_reason = 'A second listing of a club we already have' WHERE status = 'pending' AND proposal_id IN (SELECT id FROM proposals WHERE root_type = 'venue' AND root_id = ? AND state = 'needs_review')", params: [by, now, drop.id] },
    { sql: "UPDATE proposals SET state = 'rejected', decided_by = ?, decided_at = ?, decision_note = 'A second listing of a club we already have' WHERE root_type = 'venue' AND root_id = ? AND state = 'needs_review'", params: [by, now, drop.id] },
    auditStmt(by, "venue.merged", "venue", drop.id, { into: keep.id, name: drop.name, kept: keep.name, why: `Same name and phone number, ${km} km apart` }),
  ]);
  // The provider's club and the course map follow, unless the one that stays already has its own.
  if (env.LICENSED_DB && (await allowed(env, "provider_reference"))) await new D1Adapter(env.LICENSED_DB).run("UPDATE lic_clubs SET wedge_id = ?1 WHERE wedge_id = ?2 AND NOT EXISTS (SELECT 1 FROM lic_clubs WHERE wedge_id = ?1)", [keep.id, drop.id]);
  if (await allowed(env, "osm")) await new D1Adapter(env.OSM_DB).run("UPDATE osm_courses SET wedge_id = CASE WHEN EXISTS (SELECT 1 FROM osm_courses WHERE wedge_id = ?1) THEN NULL ELSE ?1 END WHERE wedge_id = ?2", [keep.id, drop.id]);
  if (await allowed(env, "open_cards")) await new D1Adapter(env.OSM_DB).run("UPDATE open_cards SET wedge_id = ? WHERE wedge_id = ?", [keep.id, drop.id]);
}

/** Today's look, once. Returns how many it merged. */
export async function mergeTwins(env: Env, db: SqlDb, by: string): Promise<number> {
  const today = nowIso().slice(0, 10);
  if ((await db.first<{ json: string }>("SELECT json FROM kept_answers WHERE k = ?", [DAY]))?.json === JSON.stringify(today)) return 0;
  await db.run("INSERT INTO kept_answers (k, json, at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET json = excluded.json, at = excluded.at", [DAY, JSON.stringify(today), nowIso()]);
  const all = await db.all<Listing>(
    `SELECT v.id, v.name, v.phone, v.country_code, v.latitude, v.longitude, ${FULLER.map((f) => `v.${f}`).join(", ")},
       (SELECT COUNT(*) FROM courses c WHERE c.venue_id = v.id AND c.status <> 'retired') AS courses, EXISTS (SELECT 1 FROM audit_log a WHERE a.entity_type = 'venue' AND a.entity_id = v.id AND a.action = 'venue.merged') AS was
     FROM (SELECT json_group_array(id) AS ids FROM venues WHERE status = 'published' AND phone IS NOT NULL GROUP BY phone, country_code HAVING COUNT(*) BETWEEN 2 AND ${CHAIN}) g
       CROSS JOIN json_each(g.ids) j CROSS JOIN venues v ON v.id = j.value WHERE v.name IS NOT NULL AND v.latitude IS NOT NULL AND v.longitude IS NOT NULL LIMIT 2000`);
  let n = 0;
  for (const { drop, keep } of twinsIn(all).slice(0, A_DAY)) {
    try { await merge(env, db, by, drop, keep); n++; } catch (e) { problem("autopilot", "Two listings of one club couldn't be merged", e); }
  }
  return n;
}
