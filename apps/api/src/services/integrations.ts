/** What an integration may do, testing one, and collecting from it. */
import { applyMapping, applyNotes, readBody, type Mapping } from "@hub/schema";
import type { Env } from "../env.js";
import type { SqlDb } from "../lib/db.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { nowIso, uuidv7 } from "../lib/ids.js";
import { problem } from "../lib/problems.js";
import { readFeed, readHtml, sameSite } from "../lib/page.js";
import { IntegrationsRepo, type IntegrationRow } from "../repo/integrations.js";
import { SourcesRepo, type SourceRow } from "../repo/sources.js";
import { checkUrl, fetchFor } from "./fetcher.js";
import { assertSourceUsable } from "./guard.js";
import { queueClubSites, siteSample } from "./sites.js";
import { matchRequests } from "./requests.js";
import { runStep } from "./mapped.js";

/** What the source's terms allow this integration to do. Fails closed. */
export function assertIntegrationAllowed(i: Pick<IntegrationRow, "purpose" | "kind" | "mapping_json">, source: SourceRow | null): SourceRow {
  if (!source) throw notFound("Source is not in the registry");
  // Compare-only: nothing is stored, so storage rights aren't needed. The terms must still be reviewed.
  if (i.purpose === "compare") {
    if (source.review_status !== "approved") throw forbidden(`Source "${source.name}" has not been approved in the registry`);
    return source;
  }
  assertSourceUsable(source, "store");
  // A mapped import never goes near the AI agent. Everything else we fetch does, so the terms have to allow it.
  // Notes stay private, but assistants with permission can search them.
  const mapping = i.mapping_json ? (JSON.parse(i.mapping_json) as Mapping) : null;
  if (mapping) assertSourceUsable(source, mapping.entity === "note" ? "ai" : "publish");
  else if (i.kind !== "push") assertSourceUsable(source, "ai");
  return source;
}

export interface CheckResult {
  ok: boolean;
  detail: string;
  /** A glimpse of what's there: field names for an API, titles for a feed. Nothing is stored. */
  found: string[];
}

export async function testConnection(env: Env, db: SqlDb, i: IntegrationRow): Promise<CheckResult> {
  if (i.kind === "push" || !i.url) throw badRequest("invalid_field", "This one sends to us, so there is nothing to test");
  const sites = i.roster ? await siteSample(db) : null;
  if (sites && !sites.url) return { ok: false, detail: "None of the venues here has a website yet", found: [] };
  const r = await fetchFor(env, db, i, sites?.url ?? i.url);
  if (sites) return { ok: true, detail: `${sites.total.toLocaleString("en-GB")} clubs have a website. ${r.ok ? "Read one as a test" : `One was tried as a test, and it couldn't be read: ${r.detail}`}`, found: [] };
  if (!r.ok) {
    if (r.wait) throw conflict("too_soon", r.detail);
    return { ok: false, detail: r.detail, found: [] };
  }
  if (i.kind === "rss") {
    const items = readFeed(r.text, r.url);
    if (!items) return { ok: false, detail: "That address isn't an RSS or Atom feed", found: [] };
    const usable = items.filter((x) => sameSite(x.url, i.url!));
    const away = items.length - usable.length;
    return { ok: true, detail: `Feed with ${items.length} ${items.length === 1 ? "entry" : "entries"}${away ? `, ${away} on other sites that will be skipped` : ""}`, found: usable.slice(0, 5).map((x) => x.title ?? x.url) };
  }
  if (i.kind === "page") {
    const p = readHtml(r.text, r.url);
    if (p.text.length < 40) return { ok: false, detail: "The page has no readable text. It may be built with JavaScript.", found: [] };
    return { ok: true, detail: `Page read, ${p.text.length.toLocaleString("en-GB")} characters and ${p.links.length} links`, found: p.title ? [p.title] : [] };
  }
  if (i.mapping_json) {
    const read = r.cut ? null : readBody(r.text, r.type);
    if (!read) return { ok: false, detail: r.cut ? "The answer is too big to read in one go. Ask for fewer at a time." : `Answered (${r.status}), but not with data the hub can read`, found: [] };
    const m = JSON.parse(i.mapping_json) as Mapping;
    const { rows, skipped, total } = m.entity === "note" ? applyNotes(read.body, m) : applyMapping(read.body, m);
    const why = [...new Set(skipped.map((s) => s.why))].join(", ");
    return { ok: rows.length > 0, detail: `${rows.length} of ${total} records on the first page can be used${why ? ` (others have ${why})` : ""}`, found: rows.slice(0, 5).map((x) => ("title" in x ? x.title : String(x.values.name))) };
  }
  if (r.cut) return { ok: true, detail: `Connected (${r.status}). The answer is too big to read whole, so narrow it with the address`, found: [] };
  try {
    let body: unknown = JSON.parse(r.text);
    let where = "";
    if (Array.isArray(body)) {
      where = `, a list of ${body.length}`;
      body = body[0];
    }
    return { ok: true, detail: `Connected (${r.status})${where}`, found: body && typeof body === "object" ? Object.keys(body).slice(0, 30).map((k) => k.slice(0, 80)) : [] };
  } catch {
    return { ok: false, detail: `Answered (${r.status}), but not with JSON`, found: [] };
  }
}

/** Puts addresses in the agent's queue. One already waiting or being read is left alone. */
export async function queueWork(db: SqlDb, integrationId: string, items: { url: string; title: string | null }[], opts: { again: boolean; parentId?: string; venueId?: string | null; courseId?: string | null }): Promise<number> {
  if (!items.length) return 0;
  const now = nowIso();
  const rows = JSON.stringify(items.map((x) => ({ id: uuidv7(), url: x.url, title: x.title })));
  const { changes } = await db.run(
    `INSERT INTO work_items (id, integration_id, parent_id, venue_id, course_id, url, title, created_at, updated_at)
     SELECT json_extract(value,'$.id'), ?, ?, ?, ?, json_extract(value,'$.url'), json_extract(value,'$.title'), ?, ? FROM json_each(?) WHERE true
     ON CONFLICT(integration_id, url) DO UPDATE SET state = 'queued', attempts = 0, detail = NULL, updated_at = excluded.updated_at
       WHERE ? = 1 AND work_items.state NOT IN ('queued','reading')`,
    [integrationId, opts.parentId ?? null, opts.venueId ?? null, opts.courseId ?? null, now, now, rows, opts.again ? 1 : 0],
  );
  return changes;
}

export interface RunResult {
  ok: boolean;
  queued: number;
  detail: string;
  /** Another page is waiting, so call again. */
  more?: boolean;
  /** The site was visited a moment ago. Nothing was read and nothing is wrong. */
  wait?: boolean;
  import_id?: string;
}

/** Looks for something new. A feed queues entries not seen before; a page or API is queued to be read again. */
export async function collect(env: Env, db: SqlDb, i: IntegrationRow): Promise<RunResult> {
  if (!i.enabled) throw conflict("switched_off", "Switch it on first");
  if (i.kind === "push" || i.purpose === "compare" || !i.url) throw badRequest("invalid_field", "There is nothing to collect from this one");
  assertIntegrationAllowed(i, await new SourcesRepo(db).get(i.source_id));
  if (i.mapping_json) return runStep(env, db, i, JSON.parse(i.mapping_json) as Mapping);
  if (i.roster) {
    const n = await queueClubSites(db, i);
    return { ok: true, queued: n, detail: n ? `${n} more clubs to look at` : "Enough club websites are waiting already, or every one has been read" };
  }
  let result: RunResult;
  if (i.kind === "rss") {
    const r = await fetchFor(env, db, i, i.url);
    if (!r.ok && r.wait) return { ok: false, queued: 0, detail: r.detail, wait: true };
    const items = r.ok ? readFeed(r.text, r.url) : null;
    if (!r.ok || !items) result = { ok: false, queued: 0, detail: r.ok ? "That address isn't an RSS or Atom feed" : r.detail };
    else {
      // The source's terms cover its own site, not whatever it links to.
      const usable = items.filter((x) => { try { checkUrl(x.url); return sameSite(x.url, i.url!); } catch { return false; } });
      const queued = await queueWork(db, i.id, usable, { again: false });
      result = { ok: true, queued, detail: queued ? `${queued} new ${queued === 1 ? "entry" : "entries"} for the agent` : "Nothing new" };
    }
  } else {
    const queued = await queueWork(db, i.id, [{ url: checkUrl(i.url), title: null }], { again: true });
    result = { ok: true, queued, detail: queued ? "Added to the reading list" : "Already on the reading list" };
  }
  await new IntegrationsRepo(db).recordRun(i.id, result.ok, result.detail);
  return result;
}

/**
 * Called by the timer. One connection and up to three pages at a time, to stay inside the free plan's limits.
 * The visit is noted before it starts, so one that gets cut short goes to the back of the queue instead of blocking it.
 */
export async function collectDue(env: Env, db: SqlDb): Promise<string | null> {
  const repo = new IntegrationsRepo(db);
  const [i] = await repo.due(1);
  // A quiet moment, so see whether anything newly asked for is already here.
  if (!i) { const n = await matchRequests(env, db); return n ? `Checked ${n} course ${n === 1 ? "request" : "requests"}` : null; }
  await repo.recordRun(i.id, false, "Started, but didn't finish");
  try {
    let r = await collect(env, db, i);
    // The usual gap between requests still applies. What's left waits for the next run.
    for (let n = 0; r.more && r.ok && n < 2; n++) {
      await new Promise((f) => setTimeout(f, Number(env.SITE_GAP_MS ?? 5000) + 100));
      const next = await collect(env, db, (await repo.get(i.id))!);
      if (next.wait) break;
      r = next;
    }
    // Told to wait before it began: as if it never ran, so it's tried again next time.
    if (r.wait) { await db.run("UPDATE integrations SET last_run_at = ?, last_run_ok = ?, last_run_detail = ? WHERE id = ?", [i.last_run_at, i.last_run_ok, i.last_run_detail, i.id]); return null; }
    if (r.more) await repo.recordRun(i.id, true, r.detail);
    if (!r.ok) problem("collect", i.name, r.detail);
    return `${i.name}: ${r.detail}`;
  } catch (e) {
    await repo.recordRun(i.id, false, e instanceof Error ? e.message.slice(0, 300) : "Failed");
    problem("collect", i.name, e);
    return null;
  }
}
