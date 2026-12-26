/**
 * Publishing and rollback. The only code that writes published values, and it writes them
 * only from claims a person approved. Everything happens in one D1 batch (one transaction).
 */
import { snapshotValues, type Issue, type RootType, type Snapshot, type VenueSnapshot } from "@hub/schema";
import type { SqlDb, Stmt } from "../lib/db.js";
import { badRequest, conflict, notFound, unprocessable } from "../lib/errors.js";
import { nowIso, sha256Hex, stableStringify, uuidv7 } from "../lib/ids.js";
import { auditStmt } from "../repo/audit.js";
import { SourcesRepo } from "../repo/sources.js";
import { assertSourceUsable } from "./guard.js";
import { buildCandidate, claimsFor, getProposal, headSnapshot, internalConflicts, validateSnapshot } from "./proposals.js";
import { materialiseStmts } from "./snapshots.js";

export interface WarningAck {
  code: string;
  path: string;
  reason: string;
}

export interface PublishResult {
  publication_id: string;
  version: number;
  warnings: Issue[];
}

async function nextVersion(db: SqlDb, rootType: string, rootId: string): Promise<number> {
  const r = await db.first<{ v: number | null }>("SELECT MAX(version) AS v FROM publications WHERE root_type = ? AND root_id = ?", [rootType, rootId]);
  return (r?.v ?? 0) + 1;
}

function headStmt(rootType: string, rootId: string, publicationId: string, now: string): Stmt {
  return {
    sql: `INSERT INTO published_heads (root_type, root_id, publication_id, updated_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(root_type, root_id) DO UPDATE SET publication_id = excluded.publication_id, updated_at = excluded.updated_at`,
    params: [rootType, rootId, publicationId, now],
  };
}

/**
 * Rights are checked again for every value about to go live, including values carried over
 * from an earlier version: a source may have been edited or rejected since.
 */
async function assertSnapshotRights(db: SqlDb, snapshot: Snapshot) {
  const sources = new SourcesRepo(db);
  for (const id of new Set(snapshotValues(snapshot).map((v) => v.source_id))) assertSourceUsable(await sources.get(id), "publish");
}

export async function publishProposal(
  db: SqlDb,
  actor: string,
  proposalId: string,
  opts: { approveAll: boolean; warningAcks: WarningAck[]; note: string | null },
): Promise<PublishResult> {
  const p = await getProposal(db, proposalId);
  if (p.state !== "needs_review") throw conflict("not_open", `This proposal is ${p.state}`);
  const claims = await claimsFor(db, proposalId);
  const pending = claims.filter((c) => c.status === "pending");
  if (pending.length > 0 && !opts.approveAll) {
    throw conflict("claims_undecided", `${pending.length} claim(s) still need a decision`);
  }
  const conflicts = internalConflicts(claims);
  if (conflicts.size > 0) {
    throw conflict("conflicting_claims", "Sources disagree on some fields. Choose one value for each first.", {
      fields: [...conflicts.values()].map((list) => list.map((c) => ({ claim_id: c.id, field: c.field, value: JSON.parse(c.value_json), source: c.source_name }))),
    });
  }
  const selected = claims.filter((c) => c.status === "approved" || c.status === "pending");
  if (selected.length === 0) throw unprocessable("nothing_approved", "Every claim was rejected. Reject the proposal instead.");

  const { snapshot } = await buildCandidate(db, p, selected, actor);
  await assertSnapshotRights(db, snapshot);
  const issues = validateSnapshot(snapshot);
  const errors = issues.filter((i) => i.severity === "error");
  if (errors.length) throw unprocessable("validation_failed", "Errors block approval", errors);
  const warnings = issues.filter((i) => i.severity === "warning");
  const acks = new Map(opts.warningAcks.map((a) => [`${a.code}|${a.path}`, a]));
  const unacked = warnings.filter((w) => (acks.get(`${w.code}|${w.path}`)?.reason ?? "").trim().length < 3);
  if (unacked.length) throw unprocessable("warnings_need_reason", "Give a reason for each warning", unacked);

  const now = nowIso();
  const pubId = uuidv7();
  const version = await nextVersion(db, p.root_type, p.root_id);
  const json = stableStringify(snapshot);
  const selectedIds = JSON.stringify(selected.map((c) => c.id));

  const stmts: Stmt[] = [
    {
      sql: `INSERT INTO publications (id, root_type, root_id, version, snapshot_json, snapshot_hash, proposal_id, published_by, published_at, note, is_fixture) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [pubId, p.root_type, p.root_id, version, json, await sha256Hex(json), p.id, actor, now, opts.note, p.is_fixture],
    },
    headStmt(p.root_type, p.root_id, pubId, now),
    ...materialiseStmts(snapshot),
    // Earlier approved claims for the same fields are now superseded.
    {
      sql: `UPDATE claims SET status = 'superseded' WHERE (proposal_id, id) IN (SELECT o.proposal_id, o.id FROM proposals q CROSS JOIN claims o ON o.proposal_id = q.id
            WHERE q.root_type = ?3 AND q.root_id = ?4 AND q.id <> ?1 AND o.status = 'approved'
            AND (o.entity_type, o.entity_id, o.field) IN (SELECT n.entity_type, n.entity_id, n.field FROM claims n WHERE n.proposal_id = ?1 AND n.id IN (SELECT value FROM json_each(?2))))`,
      params: [p.id, selectedIds, p.root_type, p.root_id],
    },
    {
      sql: `UPDATE claims SET status = 'approved', reviewed_by = ?, reviewed_at = ? WHERE proposal_id = ? AND status = 'pending' AND id IN (SELECT value FROM json_each(?))`,
      params: [actor, now, p.id, selectedIds],
    },
    {
      sql: "UPDATE proposals SET state = 'approved', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ? AND state = 'needs_review'",
      params: [actor, now, opts.note, p.id],
    },
    auditStmt(actor, "publication.created", p.root_type, p.root_id, { publication_id: pubId, version, proposal_id: p.id, claims: selected.length, warnings: warnings.length }),
  ];
  if (warnings.length) {
    stmts.push({
      sql: `INSERT INTO warning_acks (id, proposal_id, code, path, reason, acked_by, acked_at)
            SELECT json_extract(value,'$.id'), ?, json_extract(value,'$.code'), json_extract(value,'$.path'), json_extract(value,'$.reason'), ?, ? FROM json_each(?)`,
      params: [p.id, actor, now, JSON.stringify(warnings.map((w) => ({ id: uuidv7(), code: w.code, path: w.path, reason: acks.get(`${w.code}|${w.path}`)!.reason.trim() })))],
    });
  }
  // UNIQUE(root, version) makes a concurrent publish fail rather than overwrite.
  try {
    await db.batch(stmts);
  } catch (e) {
    if (e instanceof Error && /UNIQUE/i.test(e.message)) throw conflict("version_race", "Someone else published this at the same time. Reload and try again.");
    throw e;
  }
  return { publication_id: pubId, version, warnings };
}

export async function rollback(db: SqlDb, actor: string, rootType: RootType, rootId: string, targetPublicationId: string, note: string): Promise<PublishResult> {
  if (note.trim().length < 3) throw badRequest("missing_field", "Give a reason for the rollback");
  const target = await db.first<{ id: string; snapshot_json: string; snapshot_hash: string; version: number; is_fixture: number }>(
    "SELECT id, snapshot_json, snapshot_hash, version, is_fixture FROM publications WHERE id = ? AND root_type = ? AND root_id = ?",
    [targetPublicationId, rootType, rootId],
  );
  if (!target) throw notFound("That version does not exist for this item");
  const head = await db.first<{ publication_id: string }>("SELECT publication_id FROM published_heads WHERE root_type = ? AND root_id = ?", [rootType, rootId]);
  if (head?.publication_id === target.id) throw conflict("already_current", "That version is already live");

  const now = nowIso();
  const pubId = uuidv7();
  const version = await nextVersion(db, rootType, rootId);
  const snapshot = JSON.parse(target.snapshot_json) as Snapshot;
  await assertSnapshotRights(db, snapshot);
  await db.batch([
    {
      sql: `INSERT INTO publications (id, root_type, root_id, version, snapshot_json, snapshot_hash, rollback_of, published_by, published_at, note, is_fixture) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [pubId, rootType, rootId, version, target.snapshot_json, target.snapshot_hash, target.id, actor, now, note.trim(), target.is_fixture],
    },
    headStmt(rootType, rootId, pubId, now),
    ...materialiseStmts(snapshot),
    auditStmt(actor, "publication.rolled_back", rootType, rootId, { publication_id: pubId, version, restored_version: target.version, note }),
  ]);
  return { publication_id: pubId, version, warnings: [] };
}

/** Takes values off a venue that turned out to be wrong. A new version, like any other change, so it can be rolled back. */
export async function withdraw(db: SqlDb, actor: string, venueId: string, claims: { id: string; proposal_id: string; field: string }[], why: string): Promise<boolean> {
  const head = await headSnapshot(db, "venue", venueId);
  if (!head || head.snapshot.kind !== "venue") return false;
  const live = claims.filter((c) => (head.snapshot as VenueSnapshot).fields[c.field]?.claim_id === c.id);
  const now = nowIso(), ids = JSON.stringify(claims.map((c) => ({ i: c.id, p: c.proposal_id })));
  const stmts: Stmt[] = [{
    sql: "UPDATE claims SET status = 'rejected', reviewed_by = ?, reviewed_at = ?, review_reason = ? WHERE (proposal_id, id) IN (SELECT json_extract(value,'$.p'), json_extract(value,'$.i') FROM json_each(?))",
    params: [actor, now, why, ids],
  }];
  if (live.length) {
    const fields = Object.fromEntries(Object.entries((head.snapshot as VenueSnapshot).fields).filter(([k]) => !live.some((c) => c.field === k)));
    const snapshot: VenueSnapshot = { ...(head.snapshot as VenueSnapshot), fields }, json = stableStringify(snapshot), id = uuidv7(), version = await nextVersion(db, "venue", venueId);
    stmts.push(
      {
        sql: `INSERT INTO publications (id, root_type, root_id, version, snapshot_json, snapshot_hash, published_by, published_at, note, is_fixture) SELECT ?, 'venue', id, ?, ?, ?, ?, ?, ?, is_fixture FROM venues WHERE id = ?`,
        params: [id, version, json, await sha256Hex(json), actor, now, why, venueId],
      },
      headStmt("venue", venueId, id, now),
      ...materialiseStmts(snapshot),
      auditStmt(actor, "publication.created", "venue", venueId, { publication_id: id, version, removed: live.map((c) => c.field), note: why }),
    );
  }
  await db.batch(stmts);
  return live.length > 0;
}
