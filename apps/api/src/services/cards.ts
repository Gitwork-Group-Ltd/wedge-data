/**
 * Scorecards sent by an app. The sender gives a club, a course and the numbers printed on the card.
 * Scores, names and round ids aren't read, so they're never kept. The same card sent by many golfers
 * is one thing to review, with a count of how many sent it.
 */
import type { Env } from "../env.js";
import type { SqlDb } from "../lib/db.js";
import { badRequest, notFound, unprocessable } from "../lib/errors.js";
import { nowIso, sha256Hex } from "../lib/ids.js";
import { normaliseName } from "../lib/normalise.js";
import { RecordsRepo } from "../repo/records.js";
import { SourcesRepo, type SourceRow } from "../repo/sources.js";
import { courseAt, slug } from "./agent.js";
import { assertSourceUsable } from "./guard.js";
import { hmac } from "./hooks.js";
import { matchVenues, parseWanted } from "./lookup.js";
import { submitProposal, type ClaimInput, type ClaimTarget } from "./proposals.js";

type Obj = Record<string, unknown>;
const MAX_TEES = 6;
interface Hole { hole: number; par?: number; stroke_index?: number; length?: number }
interface Tee { key: string; name: string; colour?: string; gender?: string; course_rating?: number; slope_rating?: number; holes: Hole[] }

const text = (o: Obj, k: string, max = 100) => { const v = o[k]; if (v == null || v === "") return undefined; if (typeof v !== "string" || v.length > max) throw badRequest("invalid_field", `${k} must be text of at most ${max} characters`); return v.trim() || undefined; };
const num = (o: Obj, k: string, where: string) => { const v = o[k]; if (v == null) return undefined; if (typeof v !== "number" || !Number.isFinite(v)) throw badRequest("invalid_field", `${where}: ${k} must be a number`); return v; };

function parseTees(raw: unknown): Tee[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_TEES) throw badRequest("invalid_field", `tees must list between 1 and ${MAX_TEES} sets of tees`);
  const keys = new Set<string>();
  return raw.map((t: Obj | null, i) => {
    const where = `Tee ${i + 1}`;
    const name = t && text(t, "name", 60);
    if (!t || !name) throw badRequest("invalid_field", `${where} needs a name, such as White`);
    const gender = text(t, "gender", 10);
    const key = [slug(name), gender].filter(Boolean).join("-");
    if (!slug(name) || keys.has(key)) throw badRequest("invalid_field", `${where}: each set of tees needs its own name`);
    keys.add(key);
    if (!Array.isArray(t.holes) || t.holes.length < 9 || t.holes.length > 36) throw badRequest("invalid_field", `${where} needs between 9 and 36 holes`);
    const seen = new Set<number>();
    const holes = t.holes.map((h: Obj | null): Hole => {
      const n = h?.hole;
      if (!h || !Number.isInteger(n) || (n as number) < 1 || (n as number) > 36 || seen.has(n as number)) throw badRequest("invalid_field", `${where}: every hole needs its own number`);
      seen.add(n as number);
      // A card prints a dash or a 0 where it has nothing to say.
      const v = (k: string) => num(h, k, `${where}, hole ${n}`) || undefined;
      return { hole: n as number, par: v("par"), stroke_index: v("stroke_index"), length: v("length") };
    }).sort((a, b) => a.hole - b.hole);
    return { key, name, colour: text(t, "colour", 30), gender, course_rating: num(t, "course_rating", where) || undefined, slope_rating: num(t, "slope_rating", where) || undefined, holes };
  }).sort((a, b) => (a.key < b.key ? -1 : 1));
}

async function whichVenue(db: SqlDb, b: Obj, live: string): Promise<string> {
  if (b.venue_id != null) {
    const v = await db.first<{ id: string }>(`SELECT v.id FROM venues v WHERE v.id = ? AND v.status = 'published' ${live}`, [String(b.venue_id)]);
    if (!v) throw notFound("We don't hold a venue with that venue_id");
    return v.id;
  }
  if (!b.club) throw badRequest("missing_field", "Say which club with venue_id, or club with a name, latitude and longitude");
  const [m] = await matchVenues(db, parseWanted([b.club]), live);
  if (m!.venue_id) return m!.venue_id;
  throw unprocessable("club_not_matched", m!.candidates.length ? "Not sure which club this is. Send venue_id for the right one." : "We don't hold that club yet", m!.candidates);
}

export async function addScorecard(env: Env, db: SqlDb, sender: { actor: string; sourceId: string; integrationId: string }, b: Obj, live: string) {
  const source: SourceRow = assertSourceUsable(await new SourcesRepo(db).get(sender.sourceId), "store");
  const unit = b.unit;
  if (unit !== "yards" && unit !== "metres") throw badRequest("invalid_field", "unit must be yards or metres");
  const tees = parseTees(b.tees);
  const played = text(b, "played_on", 10);
  if (played && (!/^\d{4}-\d{2}-\d{2}$/.test(played) || Number.isNaN(Date.parse(played)) || Date.parse(played) > Date.now() + 86_400_000)) throw badRequest("invalid_field", "played_on must be a date such as 2026-12-23, and not in the future");
  const venueId = await whichVenue(db, b, live);
  const name = text(b, "course");
  let courseId = b.course_id == null ? null : String(b.course_id);
  if (courseId) {
    if (!(await db.first("SELECT id FROM courses WHERE id = ? AND venue_id = ?", [courseId, venueId]))) throw notFound("That club has no course with that course_id");
  } else {
    const at = await courseAt(db, venueId, name);
    if (at === "unclear") throw unprocessable("which_course", "This club has several courses. Say which with course or course_id.");
    courseId = at;
  }

  // The card as printed, in one agreed order, so the same card always comes out the same.
  const card = await sha256Hex(JSON.stringify([source.id, venueId, normaliseName(name ?? ""), unit, tees.map((t) => [t.key, t.colour ?? null, t.course_rating ?? null, t.slope_rating ?? null, t.holes.map((h) => [h.hole, h.par ?? null, h.stroke_index ?? null, h.length ?? null])])]));
  const who = text(b, "contributor", 200);
  const contributor = who && env.WEBHOOK_KEY ? hex(await hmac(env.WEBHOOK_KEY, `golfer:${card}:${who}`)) : null;
  const observed = played ? `${played}T00:00:00.000Z` : nowIso();
  const record = await new RecordsRepo(db).create({
    source_id: source.id, url: null, title: name ?? null, fetched_at: nowIso(), content_hash: card, contributor_hash: contributor, metadata_json: null,
    idempotency_key: `card:${card}:${contributor ?? "one"}`, created_by: sender.actor, integration_id: sender.integrationId, is_fixture: source.kind === "fixture" ? 1 : 0,
  });

  const claims: ClaimInput[] = [];
  const say = (target: ClaimTarget, field: string, value: string | number | undefined, u: string | null = null) => { if (value !== undefined) claims.push({ target, field, value, unit: u as ClaimInput["unit"], source_record_id: record.id, observed_at: observed }); };
  say({ type: "course" }, "name", name);
  // Nine holes sent may be half a course, so only a full 18 speaks for itself.
  say({ type: "course" }, "holes_count", num(b, "holes", "The course") ?? (tees.every((t) => t.holes.length === 18) ? 18 : undefined));
  const pars = new Map<number, number>();
  for (const h of tees.flatMap((t) => t.holes)) if (h.par !== undefined && !pars.has(h.hole)) pars.set(h.hole, h.par);
  for (const [hole, par] of pars) say({ type: "hole", hole }, "par", par);
  for (const t of tees) {
    const at: ClaimTarget = { type: "tee_set", tee_key: t.key };
    say(at, "name", t.name); say(at, "colour", t.colour); say(at, "gender", t.gender); say(at, "course_rating", t.course_rating); say(at, "slope_rating", t.slope_rating);
    for (const h of t.holes) {
      const on: ClaimTarget = { type: "hole_tee", hole: h.hole, tee_key: t.key };
      if (h.par !== pars.get(h.hole)) say(on, "par", h.par);
      say(on, "stroke_index", h.stroke_index); say(on, "length", h.length, unit);
    }
  }
  const p = await submitProposal(db, sender.actor, "pipeline", { idempotency_key: `card:${card}`, title: `${name ?? "Course"}: scorecard from ${source.name}`, root_type: "course", root_id: courseId, venue_id: courseId ? null : venueId, claims }, source.id);
  return { status: p.created ? "new" : "seen", venue_id: venueId, course_id: p.root_id };
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

/** How many different golfers sent the card behind this proposal. */
export async function golfersBehind(db: SqlDb, proposalId: string): Promise<number> {
  const r = await db.first<{ n: number }>(
    `SELECT COUNT(DISTINCT r.contributor_hash) AS n FROM source_records r WHERE r.contributor_hash IS NOT NULL
      AND r.content_hash IN (SELECT o.content_hash FROM source_records o WHERE o.id = (SELECT source_record_id FROM claims WHERE proposal_id = ? LIMIT 1))`, [proposalId]);
  return r!.n;
}
