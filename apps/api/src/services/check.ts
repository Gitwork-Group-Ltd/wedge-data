/**
 * A second opinion on a scorecard before it's published: our values next to the paid provider's card for
 * the same club. Only for the reviewer's eyes. Nothing of the provider's is copied, kept or shown to an AI,
 * and a difference changes nothing by itself: the club's own card is often the newer one.
 */
import { toYards, type CourseCard, type CourseSnapshot } from "@hub/schema";
import type { Env } from "../env.js";
import { D1Adapter } from "../lib/db.js";
import { golfersBehind } from "./cards.js";
import { allowed, type Card } from "./layered.js";
import { buildCandidate, claimsFor, getProposal, internalConflicts, validateSnapshot } from "./proposals.js";
import { courseCard } from "./snapshots.js";

export interface Tally { same: number; of: number }
export interface Opinion {
  /** agrees: every par, and nearly every stroke index and length. none: no card of theirs to compare. */
  verdict: "agrees" | "differs" | "none";
  course: string | null; pars: Tally; stroke_indexes: Tally; lengths: Tally; differences: string[];
}
export interface Check extends Opinion { /** Nothing left for a person to decide value by value. */ ready: boolean; /** How many golfers sent this same card. */ golfers: number }

const CLOSE_YARDS = 5;
const NEARLY = 0.9;
const SAME_COURSE = 0.7;
const MAX_LISTED = 20;
const none = (): Opinion => ({ verdict: "none", course: null, pars: { same: 0, of: 0 }, stroke_indexes: { same: 0, of: 0 }, lengths: { same: 0, of: 0 }, differences: [] });

/** How one of their cards compares with ours. Only holes and values both have are counted. */
export function compareCards(ours: CourseCard, name: string | null, theirs: Card): Opinion {
  const out: Opinion = { ...none(), course: name };
  const count = (t: Tally, same: boolean, words: () => string) => { t.of++; if (same) t.same++; else out.differences.push(words()); };
  const either = (p: { men: (number | null)[]; women: (number | null)[] } | undefined, hole: number) => [p?.men?.[hole - 1], p?.women?.[hole - 1]].filter((x): x is number => typeof x === "number");
  for (const h of ours.holes) {
    const pars = either(theirs.par, h.number), si = either(theirs.si, h.number);
    if (h.par !== null && pars.length) count(out.pars, pars.includes(h.par), () => `Hole ${h.number} par: ${h.par} here, ${pars[0]} there`);
    const own = [...new Set(h.tees.flatMap((t) => (t.stroke_index === null ? [] : [t.stroke_index])))];
    for (const x of si.length ? own : []) count(out.stroke_indexes, si.includes(x), () => `Hole ${h.number} stroke index: ${x} here, ${si[0]} there`);
  }
  // Tee names rarely match between cards, so each of our tees is held against the closest of theirs.
  for (const t of ours.tee_sets) {
    const lengths = ours.holes.flatMap((h) => h.tees.filter((x) => x.tee_set_id === t.id && x.length !== null && x.unit).map((x) => ({ n: h.number, yards: toYards(x.length!, x.unit!) })));
    const tries = (theirs.tees ?? []).map((their) => lengths.flatMap((l) => { const v = their.lengths[l.n - 1]; return typeof v === "number" && v > 0 ? [{ ...l, there: toYards(v, theirs.unit) }] : []; }))
      .map((both) => ({ both, off: both.reduce((s, b) => s + Math.min(100, Math.abs(b.yards - b.there)), 0) + (lengths.length - both.length) * 100 }));
    const best = tries.sort((a, b) => a.off - b.off)[0];
    for (const b of best?.both ?? []) count(out.lengths, Math.abs(b.yards - b.there) <= CLOSE_YARDS, () => `Hole ${b.n}, ${t.name ?? "tee"}: ${Math.round(b.yards)} yards here, ${Math.round(b.there)} there`);
  }
  const nearly = (t: Tally) => t.of === 0 || t.same / t.of >= NEARLY;
  const holes = ours.holes.filter((h) => h.par !== null).length;
  out.verdict = holes >= 9 && out.pars.of === holes && out.pars.same === holes && nearly(out.stroke_indexes) && nearly(out.lengths) ? "agrees" : "differs";
  if (!out.pars.of && !out.stroke_indexes.of && !out.lengths.of) return none();
  out.differences = out.differences.slice(0, MAX_LISTED);
  return out;
}

/**
 * A club's own card with nothing missing and nothing that contradicts itself: every hole has a par, every tee has
 * all its lengths, and no stroke index comes up twice. Clubs change their courses, so a card like this is newer
 * than the provider's when the two differ, as long as enough pars match for it to be the same course.
 */
export function standsUp(card: CourseCard, o: Opinion): boolean {
  const n = card.holes.length;
  if ((n !== 9 && n !== 18) || card.holes.some((h) => h.par === null) || !card.tee_sets.length) return false;
  if (!o.pars.of || o.pars.same / o.pars.of < SAME_COURSE) return false;
  return card.tee_sets.every((t) => {
    const tees = card.holes.map((h) => h.tees.find((x) => x.tee_set_id === t.id));
    const si = tees.flatMap((x) => (x && x.stroke_index !== null ? [x.stroke_index] : []));
    return tees.every((x) => x && x.length !== null) && (si.length === 0 || (si.length === n && new Set(si).size === n));
  });
}

const score = (o: Opinion) => (o.verdict === "agrees" ? 1e6 : 0) + (o.pars.same + o.stroke_indexes.same + o.lengths.same) / Math.max(1, o.pars.of + o.stroke_indexes.of + o.lengths.of);

/** The club's closest card. A club with several courses is matched on the numbers, not the name. */
export async function secondOpinion(env: Env, venueId: string, ours: CourseCard): Promise<Opinion> {
  if (!env.LICENSED_DB || !(await allowed(env, "provider_reference"))) return none();
  const rows = await new D1Adapter(env.LICENSED_DB).all<{ name: string | null; card_json: string }>(
    "SELECT c.name, c.card_json FROM lic_clubs k JOIN lic_courses c ON c.club_id = k.id WHERE k.wedge_id = ? AND k.linked = 1 AND c.has_card = 1 LIMIT 12", [venueId]);
  return rows.map((r) => compareCards(ours, r.name, JSON.parse(r.card_json) as Card)).sort((a, b) => score(b) - score(a))[0] ?? none();
}

export async function checkProposal(env: Env, id: string): Promise<Check> {
  const db = new D1Adapter(env.CORE_DB);
  const p = await getProposal(db, id);
  if (p.root_type !== "course") return { ...none(), ready: false, golfers: 0 };
  const claims = (await claimsFor(db, id)).filter((c) => c.status === "pending" || c.status === "approved");
  const clashes = internalConflicts(claims);
  const { snapshot } = await buildCandidate(db, p, claims.filter((c) => !clashes.has(`${c.entity_type}|${c.entity_id}|${c.field}`)), "preview");
  const course = snapshot as CourseSnapshot;
  const opinion = await secondOpinion(env, course.venue_id, courseCard(course));
  const clear = p.state === "needs_review" && claims.length > 0 && clashes.size === 0 && validateSnapshot(snapshot).length === 0 && claims.every((c) => c.can_redistribute === 1 && c.origin === "known");
  return { ...opinion, ready: clear && opinion.verdict === "agrees", golfers: await golfersBehind(db, id) };
}
