/** Machine submission routes. They create source records and proposals. They cannot approve or publish.
 * The AI agent does not use these: its findings are checked against the page in services/agent.ts. */
import { Hono } from "hono";
import { ROOT_TYPES, type RootType } from "@hub/schema";
import { requireToken } from "../auth/middleware.js";
import { actorId, type AppBindings } from "../env.js";
import { isoDate, jsonBody, str } from "../lib/body.js";
import { D1Adapter } from "../lib/db.js";
import { badRequest, forbidden } from "../lib/errors.js";
import { AuditRepo } from "../repo/audit.js";
import { RecordsRepo } from "../repo/records.js";
import { SourcesRepo } from "../repo/sources.js";
import { assertSourceUsable } from "../services/guard.js";
import { submitProposal, type ClaimInput } from "../services/proposals.js";

export const pipeline = new Hono<AppBindings>();
pipeline.use("*", requireToken(["pipeline"]));

pipeline.post("/source-records", async (c) => {
  const b = await jsonBody(c);
  const db = new D1Adapter(c.env.CORE_DB);
  const actor = c.var.actor;
  const source = assertSourceUsable(await new SourcesRepo(db).get(str(b, "source_id", { required: true })!), "store");
  if (actor.kind === "token" && actor.sourceId && actor.sourceId !== source.id) throw forbidden("This token can only submit data for its own source");
  const url = str(b, "url");
  if (url && !/^https?:\/\//.test(url)) throw badRequest("invalid_field", "url must be http(s)");
  const metadata = b.metadata;
  if (metadata !== undefined && (typeof metadata !== "object" || metadata === null || Array.isArray(metadata))) throw badRequest("invalid_field", "metadata must be an object");
  const { id, created } = await new RecordsRepo(db).create({
    source_id: source.id,
    url,
    title: str(b, "title", { max: 300 }),
    fetched_at: isoDate(b, "fetched_at")!,
    content_hash: str(b, "content_hash", { max: 128 }),
    contributor_hash: str(b, "contributor_hash", { max: 128 }),
    metadata_json: metadata ? JSON.stringify(metadata) : null,
    idempotency_key: str(b, "idempotency_key", { required: true, max: 200 })!,
    created_by: actorId(actor),
    integration_id: actor.kind === "token" ? actor.integrationId : null,
    is_fixture: source.kind === "fixture" ? 1 : 0,
  });
  if (created) await new AuditRepo(db).log(actorId(actor), "source_record.created", "source", source.id, { record_id: id });
  return c.json({ id, created }, created ? 201 : 200);
});

pipeline.post("/proposals", async (c) => {
  const b = await jsonBody(c);
  const root = str(b, "root_type", { required: true });
  if (!(ROOT_TYPES as readonly unknown[]).includes(root)) throw badRequest("invalid_field", `root_type must be one of ${ROOT_TYPES.join(", ")}`);
  const actor = c.var.actor;
  const r = await submitProposal(new D1Adapter(c.env.CORE_DB), actorId(actor), "pipeline", {
    idempotency_key: str(b, "idempotency_key", { required: true, max: 200 })!,
    title: str(b, "title", { required: true, max: 200 })!,
    root_type: root as RootType,
    root_id: str(b, "root_id"),
    venue_id: str(b, "venue_id"),
    claims: b.claims as ClaimInput[],
  }, actor.kind === "token" ? actor.sourceId : null);
  return c.json(r, r.created ? 201 : 200);
});
