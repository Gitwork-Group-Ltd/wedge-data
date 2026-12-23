/** Admin routes. People only, through Cloudflare Access. Tokens are refused by requireUser. */
import { Hono } from "hono";
import { PROPOSAL_STATES, ROLES, SOURCE_KINDS, SOURCE_REVIEW_STATES, TOKEN_SCOPES, type ProposalState, type Role, type SourceKind, type SourceReviewState, type TokenScope } from "@hub/schema";
import { requireUser } from "../auth/middleware.js";
import { actorId, isProduction, type AppBindings } from "../env.js";
import { bool01, isoDate, jsonBody, str } from "../lib/body.js";
import { D1Adapter } from "../lib/db.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { normaliseName } from "../lib/normalise.js";
import { AuditRepo } from "../repo/audit.js";
import { SourcesRepo, type NewSource } from "../repo/sources.js";
import { TokensRepo } from "../repo/tokens.js";
import { UsersRepo } from "../repo/users.js";
import { decideClaim, headSnapshot, proposalDetail, rejectProposal } from "../services/proposals.js";
import { publishProposal, rollback, type WarningAck } from "../services/publish.js";

export const admin = new Hono<AppBindings>();

admin.get("/me", requireUser("viewer"), (c) => c.json(c.var.actor));

admin.get("/overview", requireUser("viewer"), async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const [proposals, sources, courses, requests] = await Promise.all([
    db.all<{ state: string; n: number }>("SELECT state, COUNT(*) AS n FROM proposals GROUP BY state"),
    db.all<{ review_status: string; n: number }>("SELECT review_status, COUNT(*) AS n FROM sources GROUP BY review_status"),
    db.all<{ status: string; n: number }>("SELECT status, COUNT(*) AS n FROM courses GROUP BY status"),
    db.all<{ status: string; n: number; demand: number }>("SELECT status, COUNT(*) AS n, SUM(demand_count) AS demand FROM course_requests GROUP BY status"),
  ]);
  return c.json({ proposals, sources, courses, requests });
});

// ---------------------------------------------------------------- sources
function parseSource(b: Record<string, unknown>): Omit<NewSource, "created_by"> {
  const kind = str(b, "kind", { required: true })!;
  if (!(SOURCE_KINDS as readonly string[]).includes(kind)) throw badRequest("invalid_field", `kind must be one of ${SOURCE_KINDS.join(", ")}`);
  const terms = str(b, "terms_url", { required: true })!;
  if (!/^https?:\/\//.test(terms)) throw badRequest("invalid_field", "terms_url must be an http(s) URL");
  const origin = str(b, "origin") ?? "known";
  if (origin !== "known" && origin !== "unknown") throw badRequest("invalid_field", "origin must be known or unknown");
  const days = b.max_cache_days;
  if (days !== undefined && days !== null && (!Number.isInteger(days) || (days as number) < 1)) throw badRequest("invalid_field", "max_cache_days must be a whole number above 0, or empty");
  const shareAlike = bool01(b, "share_alike");
  if (shareAlike === 1 && kind !== "osm") throw badRequest("invalid_field", "Share-alike sources must be registered as kind osm. Their data goes to the OSM database, not core.");
  return {
    name: str(b, "name", { required: true, max: 200 })!,
    kind: kind as SourceKind,
    licence: str(b, "licence", { required: true, max: 200 })!,
    terms_url: terms,
    date_checked: isoDate(b, "date_checked")!,
    attribution: str(b, "attribution", { required: true, max: 500 })!,
    can_store: bool01(b, "can_store"),
    can_redistribute: bool01(b, "can_redistribute"),
    can_use_with_ai: bool01(b, "can_use_with_ai"),
    share_alike: shareAlike,
    max_cache_days: (days as number | null | undefined) ?? null,
    origin,
    notes: str(b, "notes"),
  };
}

admin.get("/sources", requireUser("viewer"), async (c) => c.json({ sources: await new SourcesRepo(new D1Adapter(c.env.CORE_DB)).list() }));

admin.post("/sources", requireUser("admin"), async (c) => {
  const s = parseSource(await jsonBody(c));
  if (s.kind === "fixture" && isProduction(c.env)) throw forbidden("Fictional fixtures are not allowed in production");
  const db = new D1Adapter(c.env.CORE_DB);
  const by = actorId(c.var.actor);
  let id: string;
  try {
    id = await new SourcesRepo(db).create({ ...s, created_by: by });
  } catch (e) {
    if (e instanceof Error && /UNIQUE/i.test(e.message)) throw conflict("duplicate", "A source with that name exists");
    throw e;
  }
  await new AuditRepo(db).log(by, "source.created", "source", id, s);
  return c.json({ id }, 201);
});

admin.put("/sources/:id", requireUser("admin"), async (c) => {
  const s = parseSource(await jsonBody(c));
  const db = new D1Adapter(c.env.CORE_DB);
  const { changes } = await new SourcesRepo(db).update(c.req.param("id"), s);
  if (!changes) throw notFound("Source not found");
  await new AuditRepo(db).log(actorId(c.var.actor), "source.updated", "source", c.req.param("id"), s);
  return c.json({ ok: true, review_status: "unreviewed" });
});

admin.post("/sources/:id/review", requireUser("admin"), async (c) => {
  const b = await jsonBody(c);
  const status = str(b, "status", { required: true })!;
  if (!(SOURCE_REVIEW_STATES as readonly string[]).includes(status)) throw badRequest("invalid_field", "status must be unreviewed, approved or rejected");
  const db = new D1Adapter(c.env.CORE_DB);
  const by = actorId(c.var.actor);
  const { changes } = await new SourcesRepo(db).review(c.req.param("id"), status as SourceReviewState, by);
  if (!changes) throw notFound("Source not found");
  await new AuditRepo(db).log(by, "source.reviewed", "source", c.req.param("id"), { status });
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- proposals
admin.get("/proposals", requireUser("viewer"), async (c) => {
  const state = c.req.query("state") ?? "needs_review";
  if (!(PROPOSAL_STATES as readonly string[]).includes(state)) throw badRequest("invalid_field", "Unknown state");
  const db = new D1Adapter(c.env.CORE_DB);
  const rows = await db.all(
    `SELECT p.id, p.root_type, p.root_id, p.title, p.state, p.created_by, p.created_via, p.created_at, p.decided_by, p.decided_at, p.is_fixture,
       (SELECT COUNT(*) FROM claims c WHERE c.proposal_id = p.id) AS claim_count,
       (SELECT COUNT(DISTINCT r.source_id) FROM claims c JOIN source_records r ON r.id = c.source_record_id WHERE c.proposal_id = p.id) AS source_count
     FROM proposals p WHERE p.state = ? ORDER BY p.created_at LIMIT 200`,
    [state as ProposalState],
  );
  return c.json({ proposals: rows });
});

admin.get("/proposals/:id", requireUser("viewer"), async (c) => c.json(await proposalDetail(new D1Adapter(c.env.CORE_DB), c.req.param("id"))));

admin.post("/proposals/:id/claims/:claimId/decision", requireUser("reviewer"), async (c) => {
  const b = await jsonBody(c);
  const decision = str(b, "decision", { required: true });
  if (decision !== "approve" && decision !== "reject") throw badRequest("invalid_field", "decision must be approve or reject");
  await decideClaim(new D1Adapter(c.env.CORE_DB), actorId(c.var.actor), c.req.param("id"), c.req.param("claimId"), decision, str(b, "reason", { max: 500 }));
  return c.json({ ok: true });
});

admin.post("/proposals/:id/publish", requireUser("reviewer"), async (c) => {
  const b = await jsonBody(c);
  const acksRaw = Array.isArray(b.warning_acks) ? b.warning_acks : [];
  const acks: WarningAck[] = acksRaw.map((a) => {
    const o = (a ?? {}) as Record<string, unknown>;
    return { code: str(o, "code", { required: true })!, path: str(o, "path", { required: true })!, reason: str(o, "reason", { max: 500 }) ?? "" };
  });
  const result = await publishProposal(new D1Adapter(c.env.CORE_DB), actorId(c.var.actor), c.req.param("id"), {
    approveAll: b.approve_all === true,
    warningAcks: acks,
    note: str(b, "note", { max: 500 }),
  });
  return c.json(result, 201);
});

admin.post("/proposals/:id/reject", requireUser("reviewer"), async (c) => {
  const b = await jsonBody(c);
  await rejectProposal(new D1Adapter(c.env.CORE_DB), actorId(c.var.actor), c.req.param("id"), str(b, "note", { required: true, max: 500 })!);
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- courses and venues
admin.get("/courses", requireUser("viewer"), async (c) => {
  const q = normaliseName(c.req.query("q") ?? "");
  const db = new D1Adapter(c.env.CORE_DB);
  const rows = await db.all(
    `SELECT c.id, c.name, c.status, c.holes_count, c.par_total, v.name AS venue_name, v.country_code, p.version, p.published_at
     FROM courses c JOIN venues v ON v.id = c.venue_id
     LEFT JOIN published_heads h ON h.root_type = 'course' AND h.root_id = c.id LEFT JOIN publications p ON p.id = h.publication_id
     WHERE (? = '' OR c.normalised_name LIKE ? ESCAPE '\\' OR v.normalised_name LIKE ? ESCAPE '\\')
     ORDER BY c.normalised_name LIMIT 100`,
    [q, `%${q}%`, `%${q}%`],
  );
  return c.json({ courses: rows });
});

admin.get("/:root{courses|venues}/:id", requireUser("viewer"), async (c) => {
  const rootType = c.req.param("root") === "courses" ? "course" : "venue";
  const id = c.req.param("id");
  const db = new D1Adapter(c.env.CORE_DB);
  const head = await headSnapshot(db, rootType, id);
  const history = await db.all(
    `SELECT id, version, published_by, published_at, note, rollback_of, proposal_id, snapshot_hash FROM publications WHERE root_type = ? AND root_id = ? ORDER BY version DESC`,
    [rootType, id],
  );
  if (!head && history.length === 0) throw notFound();
  return c.json({ current: head, history, audit: await new AuditRepo(db).list({ entityType: rootType, entityId: id, limit: 50 }) });
});

admin.post("/:root{courses|venues}/:id/rollback", requireUser("reviewer"), async (c) => {
  const rootType = c.req.param("root") === "courses" ? "course" : "venue";
  const b = await jsonBody(c);
  const result = await rollback(
    new D1Adapter(c.env.CORE_DB), actorId(c.var.actor), rootType, c.req.param("id"),
    str(b, "publication_id", { required: true })!, str(b, "note", { required: true, max: 500 })!,
  );
  return c.json(result, 201);
});

// ---------------------------------------------------------------- people, tokens, audit
admin.get("/users", requireUser("admin"), async (c) => c.json({ users: await new UsersRepo(new D1Adapter(c.env.CORE_DB)).list() }));

admin.put("/users/:email", requireUser("admin"), async (c) => {
  const b = await jsonBody(c);
  const role = str(b, "role", { required: true })!;
  if (!(ROLES as readonly string[]).includes(role)) throw badRequest("invalid_field", `role must be one of ${ROLES.join(", ")}`);
  if (typeof b.active !== "boolean") throw badRequest("invalid_field", "active must be true or false");
  const email = c.req.param("email").toLowerCase();
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw badRequest("invalid_field", "email is not valid");
  const me = c.var.actor;
  if (me.kind === "user" && me.email === email && (role !== "admin" || !b.active)) throw conflict("self_lockout", "You can't remove your own admin access");
  const db = new D1Adapter(c.env.CORE_DB);
  await new UsersRepo(db).upsert(email, role as Role, b.active);
  await new AuditRepo(db).log(actorId(me), "user.updated", "user", email, { role, active: b.active });
  return c.json({ ok: true });
});

admin.get("/tokens", requireUser("admin"), async (c) => c.json({ tokens: await new TokensRepo(new D1Adapter(c.env.CORE_DB)).list() }));

admin.post("/tokens", requireUser("admin"), async (c) => {
  const b = await jsonBody(c);
  const scope = str(b, "scope", { required: true })!;
  if (!(TOKEN_SCOPES as readonly string[]).includes(scope)) throw badRequest("invalid_field", `scope must be one of ${TOKEN_SCOPES.join(", ")}`);
  const db = new D1Adapter(c.env.CORE_DB);
  const by = actorId(c.var.actor);
  const { id, token } = await new TokensRepo(db).create(str(b, "name", { required: true, max: 100 })!, scope as TokenScope, by, isoDate(b, "expires_at", false));
  await new AuditRepo(db).log(by, "token.created", "token", id, { scope });
  return c.json({ id, token, note: "Shown once. Store it in a secret manager." }, 201);
});

admin.delete("/tokens/:id", requireUser("admin"), async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const { changes } = await new TokensRepo(db).revoke(c.req.param("id"));
  if (!changes) throw notFound("Token not found or already revoked");
  await new AuditRepo(db).log(actorId(c.var.actor), "token.revoked", "token", c.req.param("id"));
  return c.json({ ok: true });
});

admin.get("/audit", requireUser("viewer"), async (c) =>
  c.json({ entries: await new AuditRepo(new D1Adapter(c.env.CORE_DB)).list({ entityType: c.req.query("entity_type"), entityId: c.req.query("entity_id"), limit: Number(c.req.query("limit") ?? 100) || 100 }) }),
);
