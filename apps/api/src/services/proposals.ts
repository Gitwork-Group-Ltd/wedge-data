/**
 * Proposals: submission by machines, review by people.
 * Submitting never changes published data. It creates identity rows (status 'proposed') and claims.
 */
import {
  checkFieldValue,
  validateCourse,
  validateEquipment,
  type ClaimState,
  type EntityType,
  type Issue,
  type LengthUnit,
  type ProposalState,
  type RootType,
  type PublishedValue,
  type Snapshot,
} from "@hub/schema";
import type { SqlDb, Stmt } from "../lib/db.js";
import { badRequest, conflict, forbidden, notFound, unprocessable } from "../lib/errors.js";
import { nowIso, uuidv7 } from "../lib/ids.js";
import { normaliseName } from "../lib/normalise.js";
import { auditStmt } from "../repo/audit.js";
import { SourcesRepo, type SourceRow } from "../repo/sources.js";
import type { SourceRecordRow } from "../repo/records.js";
import { assertSourceUsable } from "./guard.js";
import {
  applyCourseClaims,
  applyEquipmentClaims,
  applyVenueClaims,
  courseCard,
  emptyCourseSnapshot,
  emptyEquipmentSnapshot,
  emptyVenueSnapshot,
  loadCourseIdentity,
  loadVariants,
  type ResolvedClaim,
} from "./snapshots.js";

export interface ProposalRow {
  id: string;
  root_type: RootType;
  root_id: string;
  title: string;
  state: ProposalState;
  created_by: string;
  created_via: "pipeline" | "agent" | "admin";
  idempotency_key: string;
  created_at: string;
  submitted_at: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  superseded_by: string | null;
  is_fixture: number;
}

export type ClaimTarget =
  | { type: "venue" }
  | { type: "course" }
  | { type: "tee_set"; tee_key: string }
  | { type: "hole"; hole: number }
  | { type: "hole_tee"; hole: number; tee_key: string }
  | { type: "equipment_model" }
  | { type: "equipment_variant"; variant_key: string };

export interface ClaimInput {
  target: ClaimTarget;
  field: string;
  value: unknown;
  unit?: string | null;
  source_record_id: string;
  observed_at: string;
  /** The words the value was read from. */
  evidence?: string | null;
}

export interface ProposalInput {
  idempotency_key: string;
  title: string;
  root_type: RootType;
  /** Existing entity. Omit to propose a new one. */
  root_id?: string | null;
  /** Needed for a new course. */
  venue_id?: string | null;
  claims: ClaimInput[];
}

const MAX_CLAIMS = 1500;
const TEE_KEY_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;

const TARGETS: Record<RootType, EntityType[]> = {
  venue: ["venue"],
  course: ["course", "tee_set", "hole", "hole_tee"],
  equipment: ["equipment_model", "equipment_variant"],
};

/** The identity of a model, so importing it twice finds it instead of adding a second one. */
function equipmentKey(claims: ClaimInput[]): string {
  const get = (field: string) => claims.find((c) => c.target.type === "equipment_model" && c.field === field)?.value;
  const parts = [get("brand"), get("category"), get("model_year") ?? "-", get("name")];
  if (parts.some((p) => p === undefined)) throw badRequest("missing_field", "New equipment needs a brand, a category and a name");
  return parts.map((p) => (p === "-" ? p : normaliseName(String(p).replace(/\+/g, " plus ")).replace(/ /g, "-"))).join(":");
}

export async function submitProposal(
  db: SqlDb,
  actor: string,
  via: "pipeline" | "agent" | "admin",
  input: ProposalInput,
  /** Set when the token belongs to an integration: every record must come from this source. */
  onlySourceId: string | null = null,
): Promise<{ id: string; root_id: string; created: boolean }> {
  const existing = await db.first<ProposalRow>("SELECT * FROM proposals WHERE idempotency_key = ?", [input.idempotency_key]);
  if (existing) return { id: existing.id, root_id: existing.root_id, created: false };

  if (!Array.isArray(input.claims) || input.claims.length === 0) throw badRequest("no_claims", "A proposal needs at least one claim");
  if (input.claims.length > MAX_CLAIMS) throw badRequest("too_many_claims", `At most ${MAX_CLAIMS} claims per proposal`);

  // 1. Shape and field checks, before touching the database.
  const errors: { index: number; error: string }[] = [];
  input.claims.forEach((c, index) => {
    const t = c?.target;
    const allowed = TARGETS[input.root_type];
    if (!t || !allowed.includes(t.type as EntityType)) {
      errors.push({ index, error: `Target must be one of ${allowed.join(", ")}` });
      return;
    }
    if ((t.type === "tee_set" || t.type === "hole_tee") && (typeof t.tee_key !== "string" || !TEE_KEY_RE.test(t.tee_key))) {
      errors.push({ index, error: "tee_key must be lower-case letters, digits and hyphens" });
      return;
    }
    if (t.type === "equipment_variant" && (typeof t.variant_key !== "string" || !TEE_KEY_RE.test(t.variant_key))) {
      errors.push({ index, error: "variant_key must be lower-case letters, digits and hyphens" });
      return;
    }
    if ((t.type === "hole" || t.type === "hole_tee") && (!Number.isInteger(t.hole) || t.hole < 1 || t.hole > 72)) {
      errors.push({ index, error: "hole must be a whole number from 1 to 72" });
      return;
    }
    if (typeof c.source_record_id !== "string") errors.push({ index, error: "source_record_id is required" });
    if (typeof c.observed_at !== "string" || Number.isNaN(Date.parse(c.observed_at))) errors.push({ index, error: "observed_at must be an ISO date" });
    const check = checkFieldValue(t.type as EntityType, c.field, c.value, c.unit);
    if (!check.ok) errors.push({ index, error: check.error! });
  });
  if (errors.length) throw unprocessable("invalid_claims", `${errors.length} claim(s) are invalid`, errors.slice(0, 50));

  // 2. Sources: every record must exist and its source must be usable. Fails closed.
  const recordIds = [...new Set(input.claims.map((c) => c.source_record_id))];
  const records = await db.all<SourceRecordRow>(
    "SELECT * FROM source_records WHERE id IN (SELECT value FROM json_each(?))",
    [JSON.stringify(recordIds)],
  );
  const recordById = new Map(records.map((r) => [r.id, r]));
  const missing = recordIds.filter((id) => !recordById.has(id));
  if (missing.length) throw unprocessable("unknown_source_record", "Some source records do not exist", missing);
  if (onlySourceId && records.some((r) => r.source_id !== onlySourceId)) throw forbidden("This token can only submit data for its own source");
  const sources = new Map<string, SourceRow>();
  const sourcesRepo = new SourcesRepo(db);
  for (const sid of new Set(records.map((r) => r.source_id))) {
    const src = assertSourceUsable(await sourcesRepo.get(sid), "store");
    if (via === "agent") assertSourceUsable(src, "ai");
    sources.set(sid, src);
  }
  const fixtureFlags = new Set(records.map((r) => r.is_fixture));
  if (fixtureFlags.size > 1) throw unprocessable("mixed_fixture", "A proposal cannot mix fictional fixtures with real data");
  const isFixture = records[0]!.is_fixture;

  // 3. Identity: find or create the root and its child rows.
  const now = nowIso();
  const identityStmts: Stmt[] = [];
  let rootId = input.root_id ?? null;
  if (input.root_type === "venue") {
    if (rootId) {
      const v = await db.first<{ is_fixture: number }>("SELECT is_fixture FROM venues WHERE id = ?", [rootId]);
      if (!v) throw notFound("Venue not found");
      if (v.is_fixture !== isFixture) throw unprocessable("mixed_fixture", "Fixture data cannot be proposed for a real venue");
    } else {
      rootId = uuidv7();
      identityStmts.push({ sql: "INSERT INTO venues (id, status, is_fixture, created_at, updated_at) VALUES (?, 'proposed', ?, ?, ?)", params: [rootId, isFixture, now, now] });
    }
  } else if (input.root_type === "equipment") {
    const find = (where: string, value: string) => db.first<{ id: string; is_fixture: number }>(`SELECT id, is_fixture FROM equipment_models WHERE ${where} = ?`, [value]);
    const key = rootId ? null : equipmentKey(input.claims);
    const m = rootId ? await find("id", rootId) : await find("natural_key", key!);
    if (rootId && !m) throw notFound("Equipment not found");
    if (m && m.is_fixture !== isFixture) throw unprocessable("mixed_fixture", "Fixture data cannot be proposed for real equipment");
    if (m) rootId = m.id;
    else {
      rootId = uuidv7();
      identityStmts.push({ sql: "INSERT INTO equipment_models (id, status, natural_key, is_fixture, created_at, updated_at) VALUES (?, 'proposed', ?, ?, ?, ?)", params: [rootId, key, isFixture, now, now] });
    }
    const keys = new Set(input.claims.flatMap((c) => (c.target.type === "equipment_variant" ? [c.target.variant_key] : [])));
    identityStmts.push({
      sql: `INSERT INTO equipment_variants (id, model_id, key, created_at) SELECT json_extract(value,'$.id'), ?, json_extract(value,'$.key'), ? FROM json_each(?) WHERE true ON CONFLICT(model_id, key) DO NOTHING`,
      params: [rootId, now, JSON.stringify([...keys].map((k) => ({ id: uuidv7(), key: k })))],
    });
  } else {
    if (rootId) {
      const c = await db.first<{ venue_id: string; is_fixture: number }>("SELECT venue_id, is_fixture FROM courses WHERE id = ?", [rootId]);
      if (!c) throw notFound("Course not found");
      if (c.is_fixture !== isFixture) throw unprocessable("mixed_fixture", "Fixture data cannot be proposed for a real course");
      if (input.venue_id && input.venue_id !== c.venue_id) throw unprocessable("venue_mismatch", "That course belongs to another venue");
    } else {
      if (!input.venue_id) throw badRequest("missing_field", "A new course needs venue_id");
      const v = await db.first<{ is_fixture: number }>("SELECT is_fixture FROM venues WHERE id = ?", [input.venue_id]);
      if (!v) throw notFound("Venue not found");
      if (v.is_fixture !== isFixture) throw unprocessable("mixed_fixture", "Fixture data cannot be proposed for a real venue");
      rootId = uuidv7();
      identityStmts.push({
        sql: "INSERT INTO courses (id, venue_id, status, is_fixture, created_at, updated_at) VALUES (?, ?, 'proposed', ?, ?, ?)",
        params: [rootId, input.venue_id, isFixture, now, now],
      });
    }
    const teeKeys = new Set<string>();
    const holeNumbers = new Set<number>();
    for (const c of input.claims) {
      const t = c.target;
      if (t.type === "tee_set" || t.type === "hole_tee") teeKeys.add(t.tee_key);
      if (t.type === "hole" || t.type === "hole_tee") holeNumbers.add(t.hole);
    }
    identityStmts.push({
      sql: `INSERT INTO tee_sets (id, course_id, key, created_at) SELECT json_extract(value,'$.id'), ?, json_extract(value,'$.key'), ? FROM json_each(?) WHERE true ON CONFLICT(course_id, key) DO NOTHING`,
      params: [rootId, now, JSON.stringify([...teeKeys].map((key) => ({ id: uuidv7(), key })))],
    });
    identityStmts.push({
      sql: `INSERT INTO holes (id, course_id, number, created_at) SELECT json_extract(value,'$.id'), ?, json_extract(value,'$.number'), ? FROM json_each(?) WHERE true ON CONFLICT(course_id, number) DO NOTHING`,
      params: [rootId, now, JSON.stringify([...holeNumbers].map((number) => ({ id: uuidv7(), number })))],
    });
    const pairs = [...new Set(input.claims.filter((c) => c.target.type === "hole_tee").map((c) => `${(c.target as { hole: number }).hole}|${(c.target as { tee_key: string }).tee_key}`))];
    identityStmts.push({
      sql: `INSERT INTO hole_tees (id, hole_id, tee_set_id, created_at)
            SELECT json_extract(j.value,'$.id'), h.id, t.id, ? FROM json_each(?) AS j
            JOIN holes h ON h.course_id = ? AND h.number = json_extract(j.value,'$.hole')
            JOIN tee_sets t ON t.course_id = ? AND t.key = json_extract(j.value,'$.tee_key')
            WHERE true ON CONFLICT(hole_id, tee_set_id) DO NOTHING`,
      params: [now, JSON.stringify(pairs.map((p) => { const [hole, tee_key] = p.split("|"); return { id: uuidv7(), hole: Number(hole), tee_key }; })), rootId, rootId],
    });
  }
  await db.batch(identityStmts);

  // 4. Resolve claim targets to entity ids.
  let resolve: (t: ClaimTarget) => string;
  if (input.root_type === "venue") {
    resolve = () => rootId!;
  } else if (input.root_type === "equipment") {
    const byKey = new Map([...(await loadVariants(db, rootId!))].map(([id, key]) => [key, id]));
    resolve = (t) => (t.type === "equipment_variant" ? byKey.get(t.variant_key)! : rootId!);
  } else {
    const identity = (await loadCourseIdentity(db, rootId!))!;
    const teeByKey = new Map(identity.tee_sets.map((t) => [t.key, t.id]));
    const holeByNumber = new Map(identity.holes.map((h) => [h.number, h.id]));
    const htByPair = new Map(identity.hole_tees.map((ht) => [`${ht.hole_id}|${ht.tee_set_id}`, ht.id]));
    resolve = (t) => {
      if (t.type === "course") return rootId!;
      if (t.type === "tee_set") return teeByKey.get(t.tee_key)!;
      if (t.type === "hole") return holeByNumber.get(t.hole)!;
      if (t.type === "hole_tee") return htByPair.get(`${holeByNumber.get(t.hole)}|${teeByKey.get(t.tee_key)}`)!;
      throw new Error("unreachable");
    };
  }

  const proposalId = uuidv7();
  const rows = input.claims.map((c) => ({
    id: uuidv7(), entity_type: c.target.type, entity_id: resolve(c.target), field: c.field, value: JSON.stringify(c.value),
    unit: c.unit ?? null, source_record_id: c.source_record_id, observed_at: c.observed_at,
    evidence: typeof c.evidence === "string" ? c.evidence.slice(0, 300) : null,
  }));
  await db.batch([
    {
      sql: `INSERT INTO proposals (id, root_type, root_id, title, state, created_by, created_via, idempotency_key, created_at, submitted_at, is_fixture) VALUES (?, ?, ?, ?, 'needs_review', ?, ?, ?, ?, ?, ?)`,
      params: [proposalId, input.root_type, rootId!, input.title.slice(0, 200), actor, via, input.idempotency_key, now, now, isFixture],
    },
    {
      sql: `INSERT INTO claims (id, proposal_id, entity_type, entity_id, field, value_json, unit, source_record_id, observed_at, status, created_at, evidence)
            SELECT json_extract(value,'$.id'), ?, json_extract(value,'$.entity_type'), json_extract(value,'$.entity_id'), json_extract(value,'$.field'),
              json_extract(value,'$.value'), json_extract(value,'$.unit'), json_extract(value,'$.source_record_id'), json_extract(value,'$.observed_at'), 'pending', ?, json_extract(value,'$.evidence')
            FROM json_each(?)`,
      params: [proposalId, now, JSON.stringify(rows)],
    },
    auditStmt(actor, "proposal.submitted", input.root_type, rootId!, { proposal_id: proposalId, claims: rows.length, via }),
  ]);
  return { id: proposalId, root_id: rootId!, created: true };
}

// ------------------------------------------------------------------ review

export interface ClaimRow {
  id: string;
  proposal_id: string;
  entity_type: EntityType;
  entity_id: string;
  field: string;
  value_json: string;
  unit: LengthUnit | null;
  source_record_id: string;
  observed_at: string;
  status: ClaimState;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_reason: string | null;
  evidence: string | null;
  // joined
  record_url: string | null;
  record_title: string | null;
  record_fetched_at: string;
  source_id: string;
  source_name: string;
  source_kind: string;
  licence: string;
  can_redistribute: number;
  origin: string;
}

const CLAIM_JOIN = `SELECT c.*, r.url AS record_url, r.title AS record_title, r.fetched_at AS record_fetched_at,
  s.id AS source_id, s.name AS source_name, s.kind AS source_kind, s.licence, s.can_redistribute, s.origin
  FROM claims c JOIN source_records r ON r.id = c.source_record_id JOIN sources s ON s.id = r.source_id`;

export async function getProposal(db: SqlDb, id: string): Promise<ProposalRow> {
  const p = await db.first<ProposalRow>("SELECT * FROM proposals WHERE id = ?", [id]);
  if (!p) throw notFound("Proposal not found");
  return p;
}

export function claimsFor(db: SqlDb, proposalId: string) {
  return db.all<ClaimRow>(`${CLAIM_JOIN} WHERE c.proposal_id = ? ORDER BY c.entity_type, c.field, c.id`, [proposalId]);
}

export function toPublishedValue(c: ClaimRow, approvedBy: string, approvedAt: string): PublishedValue {
  return {
    value: JSON.parse(c.value_json) as string | number,
    unit: c.unit,
    claim_id: c.id,
    source_id: c.source_id,
    source_name: c.source_name,
    licence: c.licence,
    observed_at: c.observed_at,
    approved_by: approvedBy,
    approved_at: approvedAt,
  };
}

export async function headSnapshot(db: SqlDb, rootType: string, rootId: string): Promise<{ snapshot: Snapshot; version: number; publication_id: string } | null> {
  const row = await db.first<{ snapshot_json: string; version: number; id: string }>(
    "SELECT p.snapshot_json, p.version, p.id FROM published_heads h JOIN publications p ON p.id = h.publication_id WHERE h.root_type = ? AND h.root_id = ?",
    [rootType, rootId],
  );
  return row ? { snapshot: JSON.parse(row.snapshot_json) as Snapshot, version: row.version, publication_id: row.id } : null;
}

const targetKey = (c: { entity_type: string; entity_id: string; field: string }) => `${c.entity_type}|${c.entity_id}|${c.field}`;
const valueKey = (c: { value_json: string; unit: string | null }) => `${c.value_json}|${c.unit ?? ""}`;

/** Groups of live claims in one proposal that disagree about the same field. */
export function internalConflicts(claims: ClaimRow[]): Map<string, ClaimRow[]> {
  const groups = new Map<string, ClaimRow[]>();
  for (const c of claims) {
    if (c.status === "rejected" || c.status === "superseded") continue;
    const k = targetKey(c);
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  for (const [k, list] of groups) if (new Set(list.map(valueKey)).size < 2) groups.delete(k);
  return groups;
}

/** Builds the snapshot that would result from applying these claims to the current head. */
export async function buildCandidate(db: SqlDb, p: ProposalRow, claims: ClaimRow[], approver: string): Promise<{ snapshot: Snapshot; base: Snapshot | null; baseVersion: number }> {
  const head = await headSnapshot(db, p.root_type, p.root_id);
  const at = nowIso();
  const resolved: ResolvedClaim[] = claims.map((c) => ({ entity_type: c.entity_type, entity_id: c.entity_id, field: c.field, value: toPublishedValue(c, c.reviewed_by ?? approver, c.reviewed_at ?? at) }));
  if (p.root_type === "venue") {
    const base = (head?.snapshot as ReturnType<typeof emptyVenueSnapshot> | undefined) ?? emptyVenueSnapshot(p.root_id);
    return { snapshot: applyVenueClaims(base, resolved), base: head?.snapshot ?? null, baseVersion: head?.version ?? 0 };
  }
  if (p.root_type === "equipment") {
    const base = (head?.snapshot as ReturnType<typeof emptyEquipmentSnapshot> | undefined) ?? emptyEquipmentSnapshot(p.root_id);
    return { snapshot: applyEquipmentClaims(base, await loadVariants(db, p.root_id), resolved), base: head?.snapshot ?? null, baseVersion: head?.version ?? 0 };
  }
  const identity = await loadCourseIdentity(db, p.root_id);
  if (!identity) throw notFound("Course not found");
  const base = (head?.snapshot as ReturnType<typeof emptyCourseSnapshot> | undefined) ?? emptyCourseSnapshot(p.root_id, identity.venue_id);
  return { snapshot: applyCourseClaims(base, identity, resolved), base: head?.snapshot ?? null, baseVersion: head?.version ?? 0 };
}

export function validateSnapshot(s: Snapshot): Issue[] {
  if (s.kind === "equipment") return validateEquipment(s);
  return s.kind === "course" ? validateCourse(courseCard(s)) : [];
}

export function currentValue(s: Snapshot | null, c: ClaimRow): PublishedValue | null {
  if (!s) return null;
  if (s.kind === "venue") return c.entity_type === "venue" ? s.fields[c.field] ?? null : null;
  if (s.kind === "equipment") {
    const fields = c.entity_type === "equipment_model" ? s.fields : s.variants.find((v) => v.id === c.entity_id)?.fields;
    return fields?.[c.field] ?? null;
  }
  switch (c.entity_type) {
    case "course": return s.fields[c.field] ?? null;
    case "tee_set": return s.tee_sets.find((t) => t.id === c.entity_id)?.fields[c.field] ?? null;
    case "hole": return s.holes.find((h) => h.id === c.entity_id)?.fields[c.field] ?? null;
    case "hole_tee": return s.holes.flatMap((h) => h.tees).find((t) => t.id === c.entity_id)?.fields[c.field] ?? null;
    default: return null;
  }
}

export async function proposalDetail(db: SqlDb, id: string) {
  const p = await getProposal(db, id);
  const claims = await claimsFor(db, id);
  const live = claims.filter((c) => c.status === "pending" || c.status === "approved");
  const conflicts = internalConflicts(claims);

  // The same field claimed with a different value in other open proposals.
  const others = await db.all<ClaimRow & { other_title: string }>(
    `${CLAIM_JOIN.replace("SELECT c.*", "SELECT c.*, p.title AS other_title")} JOIN proposals p ON p.id = c.proposal_id
     WHERE c.status = 'pending' AND p.state = 'needs_review' AND c.proposal_id <> ? AND p.root_type = ? AND p.root_id = ?`,
    [id, p.root_type, p.root_id],
  );

  // Preview validation: everything that isn't rejected or in conflict.
  const preview = live.filter((c) => !conflicts.has(targetKey(c)));
  const { snapshot, base, baseVersion } = await buildCandidate(db, p, preview, "preview");
  const issues = validateSnapshot(snapshot);

  const labels = new Map<string, string>();
  if (p.root_type === "course") {
    const identity = (await loadCourseIdentity(db, p.root_id))!;
    const tee = new Map(identity.tee_sets.map((t) => [t.id, t.key]));
    const hole = new Map(identity.holes.map((h) => [h.id, h.number]));
    for (const [tid, key] of tee) labels.set(tid, key);
    for (const [hid, n] of hole) labels.set(hid, `Hole ${n}`);
    for (const ht of identity.hole_tees) labels.set(ht.id, `Hole ${hole.get(ht.hole_id)}, ${tee.get(ht.tee_set_id)}`);
  }

  if (p.root_type === "equipment") for (const [vid, key] of await loadVariants(db, p.root_id)) labels.set(vid, key);

  const venue = p.root_type === "course"
    ? await db.first<{ id: string; name: string | null }>("SELECT v.id, v.name FROM courses c JOIN venues v ON v.id = c.venue_id WHERE c.id = ?", [p.root_id])
    : null;

  return {
    proposal: p,
    venue,
    base_version: baseVersion,
    base,
    claims: claims.map((c) => ({
      id: c.id,
      entity_type: c.entity_type,
      entity_id: c.entity_id,
      label: labels.get(c.entity_id) ?? (c.entity_type === "course" ? "Course" : c.entity_type === "venue" ? "Venue" : c.entity_type === "equipment_model" ? "Model" : c.entity_id),
      field: c.field,
      value: JSON.parse(c.value_json) as string | number,
      unit: c.unit,
      status: c.status,
      review_reason: c.review_reason,
      current: currentValue(base, c),
      source: { id: c.source_id, name: c.source_name, kind: c.source_kind, licence: c.licence, publishable: c.can_redistribute === 1 && c.origin === "known" },
      record: { id: c.source_record_id, url: c.record_url, title: c.record_title, fetched_at: c.record_fetched_at },
      observed_at: c.observed_at,
      evidence: c.evidence,
      conflict: conflicts.has(targetKey(c)),
      other_proposals: others.filter((o) => targetKey(o) === targetKey(c) && valueKey(o) !== valueKey(c)).map((o) => ({ proposal_id: o.proposal_id, title: o.other_title, value: JSON.parse(o.value_json), unit: o.unit, source: o.source_name })),
    })),
    issues,
  };
}

export async function decideClaim(db: SqlDb, actor: string, proposalId: string, claimId: string, decision: "approve" | "reject", reason: string | null) {
  const p = await getProposal(db, proposalId);
  if (p.state !== "needs_review") throw conflict("not_open", `This proposal is ${p.state}`);
  const claims = await claimsFor(db, proposalId);
  const claim = claims.find((c) => c.id === claimId);
  if (!claim) throw notFound("Claim not found in this proposal");
  if (decision === "approve") {
    if (claim.can_redistribute !== 1 || claim.origin !== "known") throw forbidden(`Source "${claim.source_name}" can't be published`);
    const clash = claims.find((c) => c.id !== claimId && c.status === "approved" && targetKey(c) === targetKey(claim) && valueKey(c) !== valueKey(claim));
    if (clash) throw conflict("conflicting_claim", "Another value for this field is already approved. Reject it first.", { claim_id: clash.id });
  }
  const now = nowIso();
  await db.batch([
    { sql: "UPDATE claims SET status = ?, reviewed_by = ?, reviewed_at = ?, review_reason = ? WHERE proposal_id = ? AND id = ? AND EXISTS (SELECT 1 FROM proposals p WHERE p.id = claims.proposal_id AND p.state = 'needs_review')", params: [decision === "approve" ? "approved" : "rejected", actor, now, reason, proposalId, claimId] },
    auditStmt(actor, decision === "approve" ? "claim.approved" : "claim.rejected", claim.entity_type, claim.entity_id, { claim_id: claimId, field: claim.field, reason }),
  ]);
}

export async function rejectProposal(db: SqlDb, actor: string, id: string, note: string) {
  const p = await getProposal(db, id);
  if (p.state !== "needs_review") throw conflict("not_open", `This proposal is ${p.state}`);
  const now = nowIso();
  await db.batch([
    { sql: "UPDATE claims SET status = 'rejected', reviewed_by = ?, reviewed_at = ?, review_reason = ? WHERE proposal_id = ? AND status IN ('pending','approved')", params: [actor, now, note, id] },
    { sql: "UPDATE proposals SET state = 'rejected', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?", params: [actor, now, note, id] },
    auditStmt(actor, "proposal.rejected", p.root_type, p.root_id, { proposal_id: id, note }),
  ]);
}
