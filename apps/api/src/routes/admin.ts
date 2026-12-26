/** Admin routes. People only, through Cloudflare Access. Tokens are refused by requireUser. */
import { Hono } from "hono";
import { checkMapping, PROPOSAL_STATES, ROLES, SOURCE_KINDS, SOURCE_REVIEW_STATES, TOKEN_SCOPES, suggest, suggestNotes, type ProposalState, type Role, type RootType, type SourceKind, type SourceReviewState, type TokenScope } from "@hub/schema";
import { requireUser } from "../auth/middleware.js";
import { actorId, isProduction, type AppBindings } from "../env.js";
import { bool01, isoDate, jsonBody, str } from "../lib/body.js";
import { D1Adapter } from "../lib/db.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { normaliseName } from "../lib/normalise.js";
import { nowIso, uuidv7 } from "../lib/ids.js";
import { IntegrationsRepo, type IntegrationInput, type IntegrationRow } from "../repo/integrations.js";
import { AuditRepo } from "../repo/audit.js";
import { RecordsRepo } from "../repo/records.js";
import { SourcesRepo, type NewSource } from "../repo/sources.js";
import { TokensRepo } from "../repo/tokens.js";
import { UsersRepo } from "../repo/users.js";
import { addCost, business, namedModels, removeCost, setFigures } from "../services/business.js";
import { EDITION, GUIDE, GUIDE_NOTE } from "../content/guide.js";
import { brainDb, keepOut, readNote, notesOn, recentNotes, searchNotes, shelves } from "../services/brain.js";
import { getHook, latest, shown, signingKey, testHook, type HookRow } from "../services/hooks.js";
import { look } from "../services/mapped.js";
import { checkUrl, secretFor } from "../services/fetcher.js";
import { assertIntegrationAllowed, collect, testConnection } from "../services/integrations.js";
import { assertSourceUsable } from "../services/guard.js";
import { checkProposal } from "../services/check.js";
import { listClubs, withNamed } from "../services/clubs.js";
import { acceptAdvice, keptBack, PUBLISHABLE, waiting } from "../services/triage.js";
import { coverage } from "../services/coverage.js";
import { linkNew } from "../services/link.js";
import { addPart, batchSample, createBatch, getBatch, publishNextPart, rejectBatch } from "../services/imports.js";
import { ROSTER_URL } from "../services/sites.js";
import { acceptSuggestions, decideRequest, listRequests } from "../services/requests.js";
import { answer, ASKED, checkRequest } from "../services/signin.js";
import { originOf } from "./signin.js";
import { agentState, dataMap, integrationStatus } from "../services/layers.js";
import { acceptKind, progress, setKind, sorted } from "../services/organise.js";
import { jobsNow } from "../services/jobs.js";
import { autopilot, setAutopilot, venuesADay } from "../services/autopilot.js";
import { tournaments, tournamentsAt } from "../services/tournaments.js";
import { hidePhoto, picturesOf } from "../services/photos.js";
import { richnessOf } from "../services/richness.js";
import { ask } from "../services/ask.js";
import { conditionsAt } from "../services/conditions.js";
import { aboutVenue } from "../services/describe.js";
import { placeOf, recalls, whenToPlay } from "../services/places.js";
import { decideClaim, headSnapshot, proposalDetail, rejectProposal, submitProposal, type ClaimInput } from "../services/proposals.js";
import { publishProposal, rollback, type WarningAck } from "../services/publish.js";
import { licensedCourse, licensedTotals, licensedVenue, openCards, osmTotals, osmVenue, browse, tallyUp, searchEverything } from "../services/layered.js";

export const admin = new Hono<AppBindings>();

admin.get("/me", requireUser("viewer"), (c) => c.json(c.var.actor));

admin.get("/overview", requireUser("viewer"), async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const [waitingFor, proposals, sources, courses, requests] = await Promise.all([
    db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM proposals p WHERE p.state = 'needs_review' AND ${PUBLISHABLE}`),
    db.all<{ state: string; n: number }>("SELECT state, COUNT(*) AS n FROM proposals GROUP BY state"),
    db.all<{ review_status: string; n: number }>("SELECT review_status, COUNT(*) AS n FROM sources GROUP BY review_status"),
    db.all<{ status: string; n: number }>("SELECT status, COUNT(*) AS n FROM courses GROUP BY status"),
    db.all<{ status: string; n: number; demand: number }>("SELECT status, COUNT(*) AS n, SUM(demand_count) AS demand FROM course_requests GROUP BY status"),
  ]);
  // With autopilot on, nobody has to do anything here.
  return c.json({ waiting: (await autopilot(db)).on ? 0 : waitingFor!.n, proposals, sources, courses, requests });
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

/**
 * An uploaded file says where its data came from. Sources the hub doesn't know are added as
 * unreviewed, with the terms filled in, so approving is all that's left for a person to do.
 */
admin.post("/sources/propose", requireUser("admin"), async (c) => {
  const b = await jsonBody(c);
  if (!Array.isArray(b.sources) || b.sources.length === 0 || b.sources.length > 20) throw badRequest("invalid_field", "sources must list between 1 and 20 sources");
  const db = new D1Adapter(c.env.CORE_DB);
  const repo = new SourcesRepo(db);
  const by = actorId(c.var.actor);
  const wanted = b.sources.map((s) => parseSource(s as Record<string, unknown>));
  if (isProduction(c.env) && wanted.some((s) => s.kind === "fixture")) throw forbidden("Fictional fixtures are not allowed in production");
  const have = new Map((await repo.list()).map((s) => [s.name, s]));
  for (const s of wanted) {
    if (have.has(s.name)) continue;
    const id = await repo.create({ ...s, created_by: by });
    await new AuditRepo(db).log(by, "source.created", "source", id, s);
    have.set(s.name, (await repo.get(id))!);
  }
  return c.json({ sources: wanted.map((s) => have.get(s.name)!) });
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

// ---------------------------------------------------------------- uploads
/** One model from an uploaded file. It joins the review queue like any other proposal. */
admin.post("/imports/equipment", requireUser("reviewer"), async (c) => {
  const b = await jsonBody(c);
  const db = new D1Adapter(c.env.CORE_DB);
  const by = actorId(c.var.actor);
  const source = assertSourceUsable(await new SourcesRepo(db).get(str(b, "source_id", { required: true })!), "store");
  const url = str(b, "url", { required: true })!;
  if (!/^https?:\/\//.test(url)) throw badRequest("invalid_field", "url must be http(s)");
  const at = isoDate(b, "fetched_at")!;
  const title = str(b, "title", { required: true, max: 200 })!;
  const key = `equipment-csv:${url}:${at}`;
  if (!Array.isArray(b.claims)) throw badRequest("no_claims", "A proposal needs at least one claim");
  const { id } = await new RecordsRepo(db).create({
    source_id: source.id, url, title, fetched_at: at, content_hash: null, contributor_hash: null, metadata_json: null, idempotency_key: key, created_by: by, integration_id: null, is_fixture: source.kind === "fixture" ? 1 : 0,
  });
  const claims = (b.claims as ClaimInput[]).map((x) => ({ ...x, source_record_id: id, observed_at: at }));
  return c.json(await submitProposal(db, by, "admin", { idempotency_key: key, title, root_type: "equipment", claims }), 201);
});

admin.get("/imports", requireUser("viewer"), async (c) => c.json({
  imports: await new D1Adapter(c.env.CORE_DB).all(
    `SELECT b.*, s.name AS source_name, s.licence, s.attribution FROM import_batches b JOIN sources s ON s.id = b.source_id ORDER BY b.created_at DESC LIMIT 50`),
}));
admin.post("/imports", requireUser("reviewer"), async (c) => {
  const b = await jsonBody(c);
  return c.json(await createBatch(new D1Adapter(c.env.CORE_DB), actorId(c.var.actor), {
    source_id: str(b, "source_id", { required: true })!, title: str(b, "title", { required: true, max: 200 })!, url: str(b, "url"),
    fetched_at: isoDate(b, "fetched_at")!, file_hash: str(b, "file_hash", { required: true, max: 64 })!, parts: b.parts as number,
  }), 201);
});
admin.put("/imports/:id/parts/:part", requireUser("reviewer"), async (c) => c.json(await addPart(new D1Adapter(c.env.CORE_DB), c.req.param("id"), Number(c.req.param("part")), (await jsonBody(c)).rows)));
admin.get("/imports/:id", requireUser("viewer"), async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  return c.json({ import: await getBatch(db, c.req.param("id")), ...(await batchSample(db, c.req.param("id"))) });
});
admin.post("/imports/:id/publish", requireUser("reviewer"), async (c) => c.json(await publishNextPart(new D1Adapter(c.env.CORE_DB), actorId(c.var.actor), c.req.param("id"), (v) => linkNew(c.env, v))));
admin.post("/imports/:id/reject", requireUser("reviewer"), async (c) => {
  await rejectBatch(new D1Adapter(c.env.CORE_DB), actorId(c.var.actor), c.req.param("id"), str(await jsonBody(c), "note", { max: 500 }));
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- data map and integrations
admin.get("/map", requireUser("viewer"), async (c) => c.json(await dataMap(c.env)));
admin.get("/coverage", requireUser("viewer"), async (c) => c.json(await coverage(c.env)));

const oneOf = <T extends string>(b: Record<string, unknown>, key: string, allowed: readonly T[]): T => {
  const v = str(b, key, { required: true })!;
  if (!(allowed as readonly string[]).includes(v)) throw badRequest("invalid_field", `${key} must be one of ${allowed.join(", ")}`);
  return v as T;
};

function parseIntegration(b: Record<string, unknown>): IntegrationInput {
  const kind = oneOf(b, "kind", ["api", "rss", "page", "push"] as const);
  const hours = b.every_hours ?? 168;
  if (!Number.isInteger(hours) || (hours as number) < 1 || (hours as number) > 8760) throw badRequest("invalid_field", "every_hours must be a whole number from 1 to 8760");
  const base = {
    name: str(b, "name", { required: true, max: 100 })!, kind, source_id: str(b, "source_id", { required: true })!, provides: str(b, "provides", { max: 200 }),
    purpose: "import" as const, url: null, auth_type: "none" as const, auth_header: null, secret_name: null, every_hours: hours as number, course_id: null, mapping_json: null as string | null, roster: 0 as 0 | 1,
  };
  if (kind === "push") return base;
  if (kind === "page" && b.roster === true) return { ...base, url: ROSTER_URL, roster: 1 };
  const url = checkUrl(str(b, "url", { required: true })!);
  if (kind === "rss") return { ...base, url };
  if (kind === "page") return { ...base, url, course_id: str(b, "course_id") };
  const auth_type = oneOf(b, "auth_type", ["none", "bearer", "header"] as const);
  const auth_header = auth_type === "header" ? str(b, "auth_header", { required: true, max: 60 })! : null;
  if (auth_header && !/^[A-Za-z][A-Za-z0-9-]*$/.test(auth_header)) throw badRequest("invalid_field", "auth_header must be a header name such as X-Api-Key");
  const secret_name = auth_type === "none" ? null : str(b, "secret_name", { required: true, max: 80 })!;
  if (secret_name && !/^INTEGRATION_[A-Z0-9_]+$/.test(secret_name)) {
    throw badRequest("invalid_field", "secret_name is the name of a Worker secret and must look like INTEGRATION_ACME_KEY. Never paste the key itself.");
  }
  const mapping = b.mapping == null ? null : checkMapping(b.mapping);
  if (b.mapping != null && !mapping) throw badRequest("invalid_field", "The field mapping isn't valid");
  return { ...base, purpose: mapping ? "import" as const : oneOf(b, "purpose", ["import", "compare"] as const), mapping_json: mapping && JSON.stringify(mapping), url, auth_type, auth_header, secret_name, course_id: str(b, "course_id") };
}

/** The source and course an integration points at have to exist, and be the same sort: fictional or real. */
async function checkLinks(db: D1Adapter, i: IntegrationInput) {
  const source = await new SourcesRepo(db).get(i.source_id);
  if (!source) throw notFound("Source is not in the registry");
  if (!i.course_id) return;
  const course = await db.first<{ is_fixture: number }>("SELECT is_fixture FROM courses WHERE id = ?", [i.course_id]);
  if (!course) throw notFound("Course not found");
  if ((course.is_fixture === 1) !== (source.kind === "fixture")) throw badRequest("mixed_fixture", "Fictional and real data can't be mixed");
}

async function getIntegration(db: D1Adapter, id: string) {
  const i = await new IntegrationsRepo(db).get(id);
  if (!i) throw notFound("Integration not found");
  return i;
}

const uniqueName = (e: unknown) => {
  if (e instanceof Error && /UNIQUE/i.test(e.message)) return conflict("duplicate", "An integration with that name exists");
  return e;
};

admin.get("/integrations", requireUser("viewer"), async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const [rows, agent] = await Promise.all([new IntegrationsRepo(db).list(), agentState(db)]);
  return c.json({ integrations: rows.map((r) => ({ ...r, ...integrationStatus(r, agent.keys > 0 || !!c.env.AI), secret_set: r.secret_name ? secretFor(c.env, r.secret_name) !== null : null })) });
});

admin.post("/integrations", requireUser("admin"), async (c) => {
  const i = parseIntegration(await jsonBody(c));
  const db = new D1Adapter(c.env.CORE_DB);
  await checkLinks(db, i);
  const by = actorId(c.var.actor);
  const id = await new IntegrationsRepo(db).create(i, by).catch((e) => { throw uniqueName(e); });
  await new AuditRepo(db).log(by, "integration.created", "integration", id, i);
  return c.json({ id, enabled: false }, 201);
});

admin.put("/integrations/:id", requireUser("admin"), async (c) => {
  const i = parseIntegration(await jsonBody(c));
  const db = new D1Adapter(c.env.CORE_DB);
  const old = await getIntegration(db, c.req.param("id"));
  await checkLinks(db, i);
  // Keys already handed out follow the integration, so its source can't be swapped underneath them.
  if (old.source_id !== i.source_id || old.kind !== i.kind) throw conflict("fixed_field", "The source and type can't be changed. Add a new integration instead.");
  await new IntegrationsRepo(db).update(old.id, i).catch((e) => { throw uniqueName(e); });
  await new AuditRepo(db).log(actorId(c.var.actor), "integration.updated", "integration", old.id, i);
  return c.json({ ok: true, enabled: false });
});

admin.post("/integrations/:id/test", requireUser("admin"), async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const i = await getIntegration(db, c.req.param("id"));
  assertIntegrationAllowed(i, await new SourcesRepo(db).get(i.source_id));
  const r = await testConnection(c.env, db, i);
  await new IntegrationsRepo(db).recordCheck(i.id, r.ok, r.detail);
  await new AuditRepo(db).log(actorId(c.var.actor), "integration.tested", "integration", i.id, { ok: r.ok, detail: r.detail });
  return c.json(r);
});

admin.post("/integrations/:id/enabled", requireUser("admin"), async (c) => {
  const b = await jsonBody(c);
  if (typeof b.enabled !== "boolean") throw badRequest("invalid_field", "enabled must be true or false");
  const db = new D1Adapter(c.env.CORE_DB);
  const i = await getIntegration(db, c.req.param("id"));
  if (b.enabled) {
    assertIntegrationAllowed(i, await new SourcesRepo(db).get(i.source_id));
    if (i.kind !== "push" && i.last_check_ok !== 1) throw conflict("not_tested", "Run a successful test before switching this on");
  }
  await new IntegrationsRepo(db).setEnabled(i.id, b.enabled);
  await new AuditRepo(db).log(actorId(c.var.actor), b.enabled ? "integration.enabled" : "integration.disabled", "integration", i.id);
  return c.json({ ok: true });
});

/** Looks for something new now instead of waiting for the timer. */
admin.post("/integrations/:id/run", requireUser("admin"), async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const i = await getIntegration(db, c.req.param("id"));
  const r = await collect(c.env, db, i);
  await new AuditRepo(db).log(actorId(c.var.actor), "integration.run", "integration", i.id, { ok: r.ok, detail: r.detail });
  return c.json(r);
});

/** Reads an address once and says what's there, so its fields can be matched before anything is saved. */
admin.post("/connect/look", requireUser("admin"), async (c) => {
  const b = await jsonBody(c);
  const notes = b.into === "notes";
  const i = parseIntegration({ ...b, kind: "api", purpose: "import", name: "look", mapping: null });
  const db = new D1Adapter(c.env.CORE_DB);
  const source = assertSourceUsable(await new SourcesRepo(db).get(i.source_id), notes ? "ai" : "publish");
  const shape = await look(c.env, db, { ...i, id: "look" } as IntegrationRow);
  if ("error" in shape) return c.json({ ok: false, detail: shape.error, wait: shape.wait });
  const system = source.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0, 31) || "source";
  return c.json({ ok: true, shape, mapping: notes && shape.count > 0 ? suggestNotes(shape, system) : !notes && shape.kind === "records" ? suggest(shape, system) : null });
});

// ---------------------------------------------------------------- telling other platforms
const HOOK_ROOTS = ["venue", "course", "equipment"];
function parseHook(b: Record<string, unknown>) {
  const roots = b.roots ?? HOOK_ROOTS;
  if (!Array.isArray(roots) || !roots.length || roots.some((r) => !HOOK_ROOTS.includes(r as string))) throw badRequest("invalid_field", `roots must list some of ${HOOK_ROOTS.join(", ")}`);
  return { name: str(b, "name", { required: true, max: 100 })!, url: checkUrl(str(b, "url", { required: true })!), style: oneOf(b, "style", ["events", "slack"] as const), roots: JSON.stringify([...new Set(roots)]) };
}
admin.get("/hooks", requireUser("viewer"), async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  return c.json({ hooks: (await db.all<HookRow>("SELECT * FROM hooks ORDER BY created_at")).map(shown), signing: (c.env.WEBHOOK_KEY?.length ?? 0) >= 32 });
});
admin.post("/hooks", requireUser("admin"), async (c) => {
  const h = parseHook(await jsonBody(c));
  const db = new D1Adapter(c.env.CORE_DB);
  const [id, by, now] = [uuidv7(), actorId(c.var.actor), nowIso()];
  await db.run("INSERT INTO hooks (id, name, url, style, roots, cursor, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [id, h.name, h.url, h.style, h.roots, await latest(db), by, now, now]).catch((e) => { throw uniqueName(e); });
  await new AuditRepo(db).log(by, "hook.created", "hook", id, { name: h.name, site: new URL(h.url).host, style: h.style });
  return c.json({ id, enabled: false, signing_key: h.style === "events" && c.env.WEBHOOK_KEY ? await signingKey(c.env, { id, key_version: 1 }) : null }, 201);
});
admin.post("/hooks/:id/test", requireUser("admin"), async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const h = await getHook(db, c.req.param("id"));
  const r = await testHook(c.env, db, h);
  await new AuditRepo(db).log(actorId(c.var.actor), "hook.tested", "hook", h.id, r);
  return c.json(r);
});
admin.post("/hooks/:id/enabled", requireUser("admin"), async (c) => {
  const b = await jsonBody(c);
  if (typeof b.enabled !== "boolean") throw badRequest("invalid_field", "enabled must be true or false");
  const db = new D1Adapter(c.env.CORE_DB);
  const h = await getHook(db, c.req.param("id"));
  if (b.enabled && h.last_ok !== 1) throw conflict("not_tested", "Send a test that works before switching this on");
  await db.run("UPDATE hooks SET enabled = ?, failures = 0, next_try_at = NULL, updated_at = ? WHERE id = ?", [b.enabled ? 1 : 0, nowIso(), h.id]);
  await new AuditRepo(db).log(actorId(c.var.actor), b.enabled ? "hook.enabled" : "hook.disabled", "hook", h.id);
  return c.json({ ok: true });
});
/** A new signing key. The old one stops working straight away. */
admin.post("/hooks/:id/key", requireUser("admin"), async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const h = await getHook(db, c.req.param("id"));
  const key_version = h.key_version + 1;
  const signing_key = await signingKey(c.env, { id: h.id, key_version });
  await db.run("UPDATE hooks SET key_version = ?, updated_at = ? WHERE id = ?", [key_version, nowIso(), h.id]);
  await new AuditRepo(db).log(actorId(c.var.actor), "hook.key_changed", "hook", h.id);
  return c.json({ signing_key });
});
admin.delete("/hooks/:id", requireUser("admin"), async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const h = await getHook(db, c.req.param("id"));
  await db.run("DELETE FROM hooks WHERE id = ?", [h.id]);
  await new AuditRepo(db).log(actorId(c.var.actor), "hook.deleted", "hook", h.id, { name: h.name });
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- notes
admin.get("/notes", requireUser("viewer"), async (c) => {
  const db = brainDb(c.env);
  const q = (c.req.query("q") ?? "").slice(0, 300).trim();
  if (q) return c.json(await searchNotes(db, { q, shelf: c.req.query("shelf"), kind: c.req.query("kind"), limit: 30 }));
  const topic = (c.req.query("topic") ?? "").slice(0, 60);
  if (topic) return c.json({ hits: await notesOn(db, topic), loose: false });
  const [all, recent] = await Promise.all([shelves(db), recentNotes(db)]);
  return c.json({ shelves: all, recent });
});
admin.get("/notes/:id", requireUser("viewer"), async (c) => c.json(await readNote(brainDb(c.env), c.req.param("id"))));

admin.post("/notes/:id/keep-out", requireUser("admin"), async (c) => {
  const by = actorId(c.var.actor);
  await keepOut(brainDb(c.env), c.req.param("id"), by);
  await new AuditRepo(new D1Adapter(c.env.CORE_DB)).log(by, "note.kept_out", "note", c.req.param("id"));
  return c.json({ ok: true });
});

admin.post("/ask", requireUser("viewer"), async (c) => {
  const b = await jsonBody(c, 20_000);
  return c.json(await ask(c.env, str(b, "question", { required: true, max: 500 })!, { before: b.before, notes: true, maps: true }));
});

/** The switch that lets the hub press its own safe buttons. */
admin.get("/autopilot", requireUser("viewer"), async (c) => c.json({ ...(await autopilot(new D1Adapter(c.env.CORE_DB))), a_day: venuesADay(c.env) }));
admin.post("/autopilot", requireUser("admin"), async (c) => c.json(await setAutopilot(new D1Adapter(c.env.CORE_DB), actorId(c.var.actor), bool01(await jsonBody(c), "on") === 1)));
admin.post("/photos/:id/hide", requireUser("reviewer"), async (c) => { await hidePhoto(new D1Adapter(c.env.CORE_DB), actorId(c.var.actor), c.req.param("id")); return c.json({ ok: true }); });

/** The AI layer: what it has sorted, and a person's yes or no. */
/** The timers: when each runs, how it's doing and what went wrong. */
admin.get("/jobs", requireUser("viewer"), async (c) => c.json(await jobsNow(c.env)));
admin.get("/organised", requireUser("viewer"), async (c) => c.json(await progress(c.env, new D1Adapter(c.env.CORE_DB))));
admin.get("/organised/:kind", requireUser("viewer"), async (c) => c.json({ venues: await sorted(new D1Adapter(c.env.CORE_DB), c.req.param("kind")) }));
admin.post("/organised/:kind/accept", requireUser("reviewer"), async (c) => c.json(await acceptKind(new D1Adapter(c.env.CORE_DB), actorId(c.var.actor), c.req.param("kind"))));
admin.post("/venues/:id/kind", requireUser("reviewer"), async (c) => {
  await setKind(new D1Adapter(c.env.CORE_DB), actorId(c.var.actor), c.req.param("id"), str(await jsonBody(c), "kind", { required: true, max: 40 })!);
  return c.json({ ok: true });
});

/** What the agent has read, is reading and has waiting. */
admin.get("/work", requireUser("viewer"), async (c) => {
  const items = await new D1Adapter(c.env.CORE_DB).all(
    `SELECT w.id, w.url, w.title, w.state, w.detail, w.updated_at, i.name AS integration FROM work_items w JOIN integrations i ON i.id = w.integration_id
     ORDER BY CASE w.state WHEN 'reading' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END, w.updated_at DESC LIMIT 50`,
  );
  return c.json({ items });
});

/** A key for an outside system to send data in. It works for this integration's source only. */
admin.post("/integrations/:id/key", requireUser("admin"), async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const i = await getIntegration(db, c.req.param("id"));
  if (i.kind !== "push") throw badRequest("invalid_field", "Only integrations that send data to us need a key");
  const by = actorId(c.var.actor);
  const { id, token } = await new TokensRepo(db).create(i.name, "pipeline", by, null, i.id);
  await new AuditRepo(db).log(by, "token.created", "token", id, { scope: "pipeline", integration_id: i.id });
  return c.json({ id, token }, 201);
});

// ---------------------------------------------------------------- proposals
/** What's waiting, already sorted: what needs a person, what passed every check, and what can't be published. */
admin.get("/review", requireUser("viewer"), async (c) => c.json(await waiting(c.env, new D1Adapter(c.env.CORE_DB))));

/** Does what the AI suggested, as the person who agreed. */
admin.post("/review/:id/accept", requireUser("reviewer"), async (c) =>
  c.json(await acceptAdvice(new D1Adapter(c.env.CORE_DB), actorId(c.var.actor), c.req.param("id"), str(await jsonBody(c), "advised_at", { required: true })!)));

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

/** The same club's card from the paid provider, held against this one. For the reviewer's screen only. */
admin.get("/proposals/:id/check", requireUser("viewer"), async (c) => c.json(await checkProposal(c.env, c.req.param("id"))));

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
/** Venues and their courses in one list. Every word has to match somewhere; if nothing does, near misses are offered. */
admin.get("/places/counts", requireUser("viewer"), async (c) => c.json(await tallyUp(c.env)));

admin.get("/places", requireUser("viewer"), async (c) => {
  const ask = (k: string) => c.req.query(k) ?? "";
  const o = { q: ask("q"), country: ask("country"), page: Number(ask("page") || 1) || 1 }, more = { band: ask("band"), kind: ask("kind"), sort: ask("sort"), who: ask("who") };
  const found = more.band || more.kind || more.sort || more.who ? await browse(c.env, { ...o, ...more }) : await searchEverything(c.env, o);
  const rich = await richnessOf(c.env, found.places.map((p) => p.id));
  return c.json({ ...found, places: found.places.map((p) => { const r = rich.get(p.id)!; return { ...p, score: r.score, band: r.band, own: r.own }; }) });
});

/** One card from the paid provider. Behind sign-in only: its terms rule out serving it as an API. */
admin.get("/cards/:id", requireUser("viewer"), async (c) => {
  const course = await licensedCourse(c.env, c.req.param("id"));
  if (!course) throw notFound("Course not found");
  return c.json({ course, osm: await osmVenue(c.env, course.wedge_id) });
});
admin.get("/totals", requireUser("viewer"), async (c) => c.json({ licensed: await licensedTotals(c.env), osm: await osmTotals(c.env) }));

/** Course names for the form that ties a connection to one course. */
admin.get("/courses", requireUser("viewer"), async (c) => c.json({
  courses: await new D1Adapter(c.env.CORE_DB).all("SELECT c.id, c.name, v.name AS venue_name FROM courses c JOIN venues v ON v.id = c.venue_id ORDER BY c.normalised_name LIMIT 500"),
}));

/** What people asked for, and whether we have it. */
admin.get("/requests", requireUser("viewer"), async (c) => {
  const country = c.req.query("country") ?? "";
  return c.json(await listRequests(c.env, { q: c.req.query("q") ?? "", country: /^[A-Z]{2}$/.test(country) ? country : "", found: c.req.query("found") ?? "", page: Number(c.req.query("page") ?? 1) }));
});

/** A person says which venue a request means, or that we don't have it. */
admin.post("/requests/accept-suggestions", requireUser("reviewer"), async (c) => c.json(await acceptSuggestions(new D1Adapter(c.env.CORE_DB), actorId(c.var.actor))));
admin.post("/requests/:id/decide", requireUser("reviewer"), async (c) => {
  await decideRequest(c.env, actorId(c.var.actor), c.req.param("id"), str(await jsonBody(c), "venue_id", { max: 80 }));
  return c.json({ ok: true });
});

admin.get("/equipment", requireUser("viewer"), async (c) => {
  const q = c.req.query("q") ?? "";
  const [held, named] = await Promise.all([listClubs(new D1Adapter(c.env.CORE_DB), q), c.env.BRAIN_DB ? namedModels(brainDb(c.env)) : []]);
  return c.json({ ...held, equipment: withNamed(held.equipment, named, q) });
});

admin.get("/tournaments", requireUser("viewer"), async (c) => c.json(await tournaments(new D1Adapter(c.env.CORE_DB), {})));

// ---------------------------------------------------------------- the guide
admin.get("/guide", requireUser("viewer"), (c) => c.json({ edition: EDITION, note: GUIDE_NOTE, entries: GUIDE }));

// ---------------------------------------------------------------- Wedge's own money and usage, admins only
admin.get("/business", requireUser("admin"), async (c) => { c.header("cache-control", "no-store"); return c.json(await business(c.env)); });
admin.post("/business/costs", requireUser("admin"), async (c) => {
  const b = await jsonBody(c, 5_000);
  return c.json(await addCost(c.env, actorId(c.var.actor), { date: str(b, "date", { required: true, max: 10 })!, what: str(b, "what", { required: true, max: 200 })!, category: str(b, "category", { required: true, max: 20 })!, net: b.net, vat: b.vat }), 201);
});
admin.delete("/business/costs/:id", requireUser("admin"), async (c) => { await removeCost(c.env, actorId(c.var.actor), c.req.param("id")); return c.body(null, 204); });
admin.put("/business/figures/:period", requireUser("admin"), async (c) => {
  const b = await jsonBody(c, 30_000);
  return c.json(await setFigures(c.env, actorId(c.var.actor), { period: c.req.param("period"), so_far: b.so_far === true, source: str(b, "source", { required: true, max: 80 })!, figures: b.figures }));
});

const ROOTS: Record<string, RootType> = { courses: "course", venues: "venue", equipment: "equipment" };

admin.get("/:root{courses|venues|equipment}/:id", requireUser("viewer"), async (c) => {
  const rootType = ROOTS[c.req.param("root")]!;
  const id = c.req.param("id");
  const db = new D1Adapter(c.env.CORE_DB);
  const head = await headSnapshot(db, rootType, id);
  const history = await db.all(
    `SELECT id, version, published_by, published_at, note, rollback_of, proposal_id, snapshot_hash FROM publications WHERE root_type = ? AND root_id = ? ORDER BY version DESC`,
    [rootType, id],
  );
  const [licensed, osm, open] = rootType === "venue" ? await Promise.all([licensedVenue(c.env, id), osmVenue(c.env, id), openCards(c.env, id)]) : [null, [], []];
  const kept = !head && rootType === "equipment" ? await keptBack(db, rootType, id) : null;
  if (!head && history.length === 0 && !licensed && !kept) throw notFound();
  const where = rootType === "venue" ? (await db.first<{ name: string | null; latitude: number | null; longitude: number | null }>("SELECT name, latitude, longitude FROM venues WHERE id = ? AND status = 'published'", [id])) ?? (licensed ? { name: licensed.club.name, latitude: licensed.club.latitude, longitude: licensed.club.longitude } : { name: null, latitude: null, longitude: null }) : null;
  const more = rootType === "venue" ? {
    courses: await db.all(`SELECT c.id, c.name, c.holes_count, c.par_total, (SELECT p.version FROM published_heads h JOIN publications p ON p.id = h.publication_id WHERE h.root_type = 'course' AND h.root_id = c.id) AS version FROM courses c WHERE c.venue_id = ? ORDER BY c.normalised_name`, [id]),
    ids: await db.all("SELECT system, value, method FROM external_ids WHERE entity_type = 'venue' AND entity_id = ? AND status = 'linked' ORDER BY system", [id]),
    licensed, osm, open, richness: (await richnessOf(c.env, [id])).get(id), pictures: await picturesOf(db, id),
    tournaments: await tournamentsAt(db, { id, ...where! }),
    merged: head ? null : await db.first("SELECT k.id, k.name FROM venues v JOIN venues k ON k.id = v.merged_into WHERE v.id = ?", [id]),
  } : {};
  return c.json({ ...more, kept, current: head, history, audit: await new AuditRepo(db).list({ entityType: rootType, entityId: id, limit: 50 }) });
});

admin.post("/:root{courses|venues|equipment}/:id/rollback", requireUser("reviewer"), async (c) => {
  const rootType = ROOTS[c.req.param("root")]!;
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

/** An assistant asking to connect: who it says it is, and where it would go back to. */
admin.get("/signin", requireUser("viewer"), async (c) => {
  const twice = c.req.queries();
  if (ASKED.some((k) => (twice[k]?.length ?? 0) > 1)) throw badRequest("unsupported", "This sign-in request says the same thing twice, so it was stopped.");
  const request = c.req.query();
  const a = await checkRequest(new D1Adapter(c.env.CORE_DB), request, originOf(c));
  const to = new URL(a.redirect);
  // The page sends back exactly what was checked here, never its own reading of the address.
  return c.json({ request, name: a.app.name, goes_to: ["https:", "http:"].includes(to.protocol) ? to.host : `an app on this computer (${to.protocol})`, local: to.protocol !== "https:", notes: !!c.env.BRAIN_DB });
});
admin.post("/signin", requireUser("viewer"), async (c) => {
  const b = await jsonBody(c);
  const db = new D1Adapter(c.env.CORE_DB);
  const ask = b.request && typeof b.request === "object" ? (b.request as Record<string, unknown>) : {};
  const a = await checkRequest(db, ask, originOf(c));
  const me = c.var.actor;
  if (me.kind !== "user") throw forbidden();
  return c.json({ go: await answer(db, a, me, b.allow === true, b.notes === true, originOf(c)) });
});

admin.get("/venues/:id/about", requireUser("viewer"), async (c) => { const a = await aboutVenue(new D1Adapter(c.env.CORE_DB), c.req.param("id"), ""); if (!a) throw notFound("Venue not found"); return c.json({ sentences: a.sentences }); });
admin.get("/venues/:id/place", requireUser("viewer"), async (c) => c.json(await placeOf(new D1Adapter(c.env.CORE_DB), c.req.param("id"), "")));
admin.get("/when-to-play", requireUser("viewer"), async (c) => c.json(await whenToPlay(new D1Adapter(c.env.CORE_DB), c.req.query("month") ? Number(c.req.query("month")) : null, c.req.query("country") ?? null)));
admin.get("/recalls", requireUser("viewer"), async (c) => c.json(await recalls(new D1Adapter(c.env.CORE_DB), (c.req.query("q") ?? "").slice(0, 100))));
admin.get("/venues/:id/conditions", requireUser("viewer"), async (c) => c.json(await conditionsAt(c.env, new D1Adapter(c.env.CORE_DB), c.req.param("id"), "")));

admin.get("/platforms", requireUser("viewer"), async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const [keys, hooks] = await Promise.all([new TokensRepo(db).platforms(), db.all<{ style: string; on: number; failing: number; last_at: string | null }>("SELECT style, SUM(enabled) AS \"on\", SUM(enabled = 1 AND last_ok = 0) AS failing, MAX(CASE WHEN last_ok = 1 THEN last_at END) AS last_at FROM hooks GROUP BY style")]);
  return c.json({ keys, hooks });
});
admin.get("/tokens", requireUser("admin"), async (c) => c.json({ tokens: await new TokensRepo(new D1Adapter(c.env.CORE_DB)).list() }));

admin.post("/tokens", requireUser("admin"), async (c) => {
  const b = await jsonBody(c);
  const scope = str(b, "scope", { required: true })!;
  if (!(TOKEN_SCOPES as readonly string[]).includes(scope)) throw badRequest("invalid_field", `scope must be one of ${TOKEN_SCOPES.join(", ")}`);
  const db = new D1Adapter(c.env.CORE_DB);
  const by = actorId(c.var.actor);
  const notes = scope === "read_api" && b.notes === true;
  const shelf = scope === "intake" ? str(b, "shelf", { max: 31 }) : null;
  if (shelf && !/^[a-z][a-z0-9_-]{1,30}$/.test(shelf)) throw badRequest("invalid_field", "shelf must be a short name in lower case, such as foundry");
  const platform = str(b, "platform", { max: 31 }) ?? null;
  if (platform && !/^[a-z][a-z-]{1,30}$/.test(platform)) throw badRequest("invalid_field", "platform must be a short name in lower case, such as foundry");
  const { id, token } = await new TokensRepo(db).create(str(b, "name", { required: true, max: 100 })!, scope as TokenScope, by, isoDate(b, "expires_at", false), null, { notes, shelf, platform });
  await new AuditRepo(db).log(by, "token.created", "token", id, { scope, ...(notes ? { notes } : {}), ...(shelf ? { shelf } : {}), ...(platform ? { platform } : {}) });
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
