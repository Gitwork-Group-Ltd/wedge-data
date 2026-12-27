/**
 * Work for the AI agent. The hub fetches; the agent only reads and reports. It has no way to
 * approve, publish, delete, run SQL, choose its own websites or say where a value came from.
 */
import { checkFieldValue, FIELDS } from "@hub/schema";
import type { Env } from "../env.js";
import type { SqlDb } from "../lib/db.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { nowIso, sha256Hex } from "../lib/ids.js";
import { normaliseName } from "../lib/normalise.js";
import { dropEmails, PICTURE, readHtml, sameSite } from "../lib/page.js";
import { AuditRepo } from "../repo/audit.js";
import { IntegrationsRepo, type IntegrationRow } from "../repo/integrations.js";
import { RecordsRepo } from "../repo/records.js";
import { SourcesRepo } from "../repo/sources.js";
import { addsUp } from "../../../../agent/read.mjs";
import { readPicture } from "./ai.js";
import { checkEvidence, type Finding, usualUnit } from "./evidence.js";
import { checkUrl, fetchFor } from "./fetcher.js";
import { assertIntegrationAllowed, queueWork } from "./integrations.js";
import { submitProposal, type ClaimInput, type ClaimTarget } from "./proposals.js";

/** What the agent may report. Equipment comes in by file for now, so the agent can't submit it. */
const AGENT_TYPES = ["venue", "course", "tee_set", "hole", "hole_tee"] as const;

export interface WorkItem {
  id: string; integration_id: string; parent_id: string | null; url: string; title: string | null; state: "queued" | "reading" | "done" | "nothing" | "failed";
  attempts: number; claimed_by: string | null; claimed_at: string | null; fetched_at: string | null; content_hash: string | null; page_text: string | null;
  detail: string | null; venue_id: string | null; course_id: string | null; created_at: string; updated_at: string;
}

const STALE_MS = 30 * 60_000;
const MAX_LINKS = 5;
const TEXT_CAP = 40_000;

/** The hub's own reader, as opposed to an agent with a token. */
export const READER = "hub-reader";
/** Where club websites are in languages the code reads without the AI. */
const ABROAD = "'AT','BE','CH','DE','DK','ES','FR','IT','JP','NL','NO','PT','SE','AR','BR','CL','CO','MX'";
const finish = (db: SqlDb, id: string, state: WorkItem["state"], detail: string, hash: string | null = null) =>
  db.run("UPDATE work_items SET state = ?, detail = ?, page_text = NULL, content_hash = COALESCE(?, content_hash), updated_at = ? WHERE id = ?", [state, detail.slice(0, 300), hash, nowIso(), id]);

/** A scorecard goes ahead of everything. Then `first` puts a site's own first page ahead of pages linked from others. The next page to read, already fetched and stripped to text. Null when there is nothing to do right now. */
export async function nextItem(env: Env, db: SqlDb, tokenId: string, first = true, withoutAi = false) {
  // An agent that stopped part-way loses its item, so another run can pick it up.
  const stale = new Date(Date.now() - STALE_MS).toISOString();
  await db.run(
    "UPDATE work_items SET state = CASE WHEN attempts >= 3 THEN 'failed' ELSE 'queued' END, page_text = NULL, detail = CASE WHEN attempts >= 3 THEN 'The agent gave up three times' ELSE detail END, updated_at = ? WHERE state = 'reading' AND claimed_at < ?",
    [nowIso(), stale],
  );
  const candidates = await db.all<WorkItem>(
    // This runs every minute, so the sources are looked up once and not for each page that waits.
    `SELECT w.* FROM work_items w
     WHERE w.state = 'queued' AND w.integration_id IN (SELECT i.id FROM integrations i JOIN sources s ON s.id = i.source_id WHERE i.enabled = 1 AND s.review_status = 'approved' AND s.can_use_with_ai = 1)
       ${withoutAi ? `AND w.parent_id IS NULL AND EXISTS (SELECT 1 FROM venues v WHERE v.id = w.venue_id AND v.country_code IN (${ABROAD}))` : ""} ORDER BY w.url LIKE '%score%card%' DESC, (w.parent_id IS NULL) <> ?, w.updated_at LIMIT 4`, [first ? 1 : 0],
  );
  const busySites = new Set<string>();
  for (const item of candidates) {
    const site = new URL(item.url).hostname;
    if (busySites.has(site)) continue;
    const integration = (await new IntegrationsRepo(db).get(item.integration_id))!;
    const source = assertIntegrationAllowed(integration, await new SourcesRepo(db).get(integration.source_id));
    const claimed = await db.run("UPDATE work_items SET state = 'reading', claimed_by = ?, claimed_at = ?, attempts = attempts + 1, updated_at = ? WHERE id = ? AND state = 'queued'", [tokenId, nowIso(), nowIso(), item.id]);
    if (!claimed.changes) continue;

    const r = await fetchFor(env, db, integration, item.url, { pdf: !!env.AI, picture: !!env.AI && !withoutAi && isPicture(item.url) });
    busySites.add(site);
    if (!r.ok) {
      if (r.wait) await db.run("UPDATE work_items SET state = 'queued', attempts = attempts - 1 WHERE id = ?", [item.id]);
      else await finish(db, item.id, "failed", r.detail);
      continue;
    }
    const page = integration.kind === "api"
      ? { title: null, text: dropEmails(r.text).slice(0, TEXT_CAP), links: [], facts: {} }
      : r.pdf ? { title: null, text: await pdfText(env, r.pdf), links: [], facts: {} }
      : r.picture ? { title: "Scorecard, read from a picture", text: await pictureText(env, db, r.picture, r.type), links: [], facts: {} } : readHtml(r.text, r.url, TEXT_CAP);
    if (page.text.length < 20) {
      await finish(db, item.id, "nothing", r.picture ? "A picture without a scorecard that adds up, so nothing was taken from it." : "No readable text. It may be a picture, or built with JavaScript.");
      continue;
    }
    // Written out as a line of its own, so whoever reads the page can quote it like anything else on it.
    for (const [field, start] of Object.entries(FACT_LINES)) { const v = page.facts[field as keyof typeof FACT_LINES]; if (v) page.text = `${page.text}\n${start}${v}`; }
    if ((await sha256Hex(page.text)) === item.content_hash) {
      await finish(db, item.id, "done", "No change since it was last read");
      continue;
    }
    await db.run("UPDATE work_items SET page_text = ?, title = COALESCE(?, title), fetched_at = ? WHERE id = ?", [page.text, page.title, nowIso(), item.id]);
    return {
      id: item.id,
      url: r.url,
      title: page.title ?? item.title,
      source: source.name,
      about: await about(db, item, integration),
      text: page.text,
      // One step away from the page we were given, and one more for a picture of the card.
      links: item.parent_id ? page.links.filter((l) => isPicture(l.url)) : page.links,
    };
  }
  return null;
}

/** A PDF's words, with its tables kept as rows. Turned into text by Cloudflare, not by a model. */
async function pdfText(env: Env, pdf: ArrayBuffer): Promise<string> {
  try {
    const r = await env.AI!.toMarkdown({ name: "page.pdf", blob: new Blob([pdf], { type: "application/pdf" }) });
    // Table rows come as "| a | b |". The hub writes them "a | b |", as it does for web pages.
    return r.format === "error" ? "" : dropEmails(r.data.replace(/^\|[ \t]*/gm, "").replace(/^[ \t|:-]+(\n|$)/gm, "")).slice(0, TEXT_CAP);
  } catch (e) {
    console.error("pdf not read", e instanceof Error ? e.message : "unknown");
    return "";
  }
}

/** What was found, as part of a proposal's key. Sent twice it's one proposal, but a better reading of the same page is a new one. */
const said = async (found: Finding[]) => (await sha256Hex(JSON.stringify(found.map((f) => [f.type, f.tee, f.hole, f.field, f.value])))).slice(0, 12);
const isPicture = (url: string) => { try { return PICTURE.test(new URL(url).pathname); } catch { return false; } };
/** A scorecard's words, read from a picture. Nothing at all unless every column adds up to its own printed totals. */
async function pictureText(env: Env, db: SqlDb, picture: ArrayBuffer, type: string): Promise<string> {
  try {
    const text = dropEmails((await readPicture(env, db, picture, type)).replace(/^[ \t|:-]+$/gm, "").replace(/^\|[ \t]?/gm, "").replace(/\n{2,}/g, "\n")).slice(0, TEXT_CAP);
    return addsUp(text) ? text : "";
  } catch (e) {
    console.error("picture not read", e instanceof Error ? e.message : "unknown");
    return "";
  }
}

async function about(db: SqlDb, item: WorkItem, i: IntegrationRow) {
  const id = i.course_id ?? item.course_id;
  const row = id
    ? await db.first<{ course: string | null; venue: string | null; country_code: string | null }>("SELECT c.name AS course, v.name AS venue, v.country_code FROM courses c JOIN venues v ON v.id = c.venue_id WHERE c.id = ?", [id])
    : item.venue_id ? await db.first<{ course: string | null; venue: string | null; country_code: string | null }>("SELECT NULL AS course, name AS venue, country_code FROM venues WHERE id = ?", [item.venue_id]) : null;
  return row && { course: row.course, venue: row.venue, country: row.country_code, usual_unit: usualUnit(row.country_code) };
}

async function mine(db: SqlDb, id: string, tokenId: string): Promise<WorkItem> {
  const item = await db.first<WorkItem>("SELECT * FROM work_items WHERE id = ?", [id]);
  if (!item) throw notFound("No such item");
  if (item.state !== "reading" || item.claimed_by !== tokenId || item.page_text === null) throw conflict("not_yours", "You aren't reading that item. Ask for the next one.");
  return item;
}

/** Asks for a page linked from the one being read. Same site only. */
export async function followLink(db: SqlDb, id: string, tokenId: string, rawUrl: string) {
  const item = await mine(db, id, tokenId);
  if (item.parent_id && !isPicture(rawUrl)) throw conflict("too_deep", "Links can only be followed one step from the starting page");
  const url = checkUrl(rawUrl);
  if (!sameSite(url, item.url)) throw badRequest("other_site", "That link is on another site");
  const n = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM work_items WHERE parent_id = ?", [id]);
  if (n!.n >= MAX_LINKS) throw conflict("too_many", `At most ${MAX_LINKS} links can be followed from one page`);
  const queued = await queueWork(db, item.integration_id, [{ url, title: null }], { again: false, parentId: id, venueId: item.venue_id, courseId: item.course_id });
  // The linked page is about the same club, so its values belong with this one's.
  if (!queued && item.venue_id) await db.run("UPDATE work_items SET venue_id = ?, course_id = COALESCE(course_id, ?) WHERE integration_id = ? AND url = ? AND venue_id IS NULL", [item.venue_id, item.course_id, item.integration_id, url]);
  return { queued: queued > 0 };
}

export async function skipItem(db: SqlDb, id: string, tokenId: string, reason: string) {
  const item = await mine(db, id, tokenId);
  await finish(db, id, "nothing", reason || "Nothing useful on the page", await sha256Hex(item.page_text!));
  return { ok: true };
}

/** The hub adds this under a page's text when the page links to tee time booking. */
export const FACT_LINES = { phone: "Phone, from the site's own data: ", opening_hours: "Opening hours, as the site gives them: ", booking_url: "Tee time booking link: ", english_name: "What the club calls itself in English: " } as const;

export const slug = (s: string) => s.normalize("NFKD").toLowerCase().replace(/\b(tees?)\b/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

function parseFinding(raw: unknown): Finding | string {
  if (!raw || typeof raw !== "object") return "Not an object";
  const f = raw as Finding;
  if (!(AGENT_TYPES as readonly string[]).includes(f.type)) return `type must be one of ${AGENT_TYPES.join(", ")}`;
  const needsTee = f.type === "tee_set" || f.type === "hole_tee";
  if (needsTee && (typeof f.tee !== "string" || !slug(f.tee))) return "This type needs the tee name";
  if ((f.type === "hole" || f.type === "hole_tee") && (!Number.isInteger(f.hole) || f.hole! < 1 || f.hole! > 72)) return "This type needs a hole number";
  const def = FIELDS[f.type][f.field];
  let value: unknown = f.value;
  // Models often send "4" for 4. That is safe to read as a number; anything looser is not.
  if (def && ["int", "number", "length"].includes(def.kind) && typeof value === "string" && /^\d{1,3}(,\d{3})+$|^\d+(\.\d+)?$/.test(value.trim())) value = Number(value.replace(/,/g, ""));
  if (typeof value === "string") value = value.trim();
  const unit = def?.kind === "length" ? f.unit ?? null : null;
  const check = checkFieldValue(f.type, f.field, value, unit);
  return check.ok ? { ...f, value: value as string | number, unit } : check.error!;
}

/** The course at this club that a page means. Null for one we don't have. Two pages about one course mustn't make two. */
export async function courseAt(db: SqlDb, venueId: string, name: string | undefined): Promise<string | null | "unclear"> {
  const had = await db.all<{ id: string; name: string | null }>(
    `SELECT c.id, COALESCE(c.name, (SELECT json_extract(k.value_json, '$') FROM proposals q CROSS JOIN claims k ON k.proposal_id = q.id WHERE q.root_type = 'course' AND q.root_id = c.id AND k.entity_type = 'course' AND k.field = 'name' ORDER BY k.created_at DESC LIMIT 1)) AS name
     FROM courses c WHERE c.venue_id = ? AND c.status <> 'retired' LIMIT 20`, [venueId]);
  if (!had.length) return null;
  const same = name ? had.filter((c) => c.name && normaliseName(c.name) === normaliseName(name)) : [];
  if (same.length === 1) return same[0]!.id;
  if (had.length === 1 && (!name || !had[0]!.name)) return had[0]!.id;
  return name ? null : "unclear";
}

export interface FindingsResult {
  accepted: number;
  refused: { index: number; field: string; reason: string }[];
  proposals: string[];
}

export async function submitFindings(db: SqlDb, tokenId: string, id: string, raw: unknown): Promise<FindingsResult> {
  if (!Array.isArray(raw)) throw badRequest("invalid_field", "values must be a list");
  if (raw.length > 600) throw badRequest("too_many", "At most 600 values at a time");
  const item = await mine(db, id, tokenId);
  const integration = (await new IntegrationsRepo(db).get(item.integration_id))!;
  if (!integration.enabled) throw conflict("switched_off", "This integration was switched off");
  const source = assertIntegrationAllowed(integration, await new SourcesRepo(db).get(integration.source_id));
  const text = item.page_text!;
  const hash = await sha256Hex(text);

  const usual = (await about(db, item, integration))?.usual_unit ?? null;
  const refused: FindingsResult["refused"] = [];
  const good: Finding[] = [];
  raw.forEach((r, index) => {
    const f = parseFinding(r);
    const reason = typeof f === "string" ? f : checkEvidence(f, text, usual);
    if (typeof f === "string" || reason) refused.push({ index, field: `${(r as Finding)?.type ?? "?"}.${(r as Finding)?.field ?? "?"}`, reason: reason ?? (f as string) });
    else good.push(f);
  });

  let courseId = integration.course_id ?? item.course_id;
  let venueId = item.venue_id;
  if (courseId) venueId = (await db.first<{ venue_id: string }>("SELECT venue_id FROM courses WHERE id = ?", [courseId]))!.venue_id;
  const venueFindings = good.filter((f) => f.type === "venue");
  let courseFindings = good.filter((f) => f.type !== "venue");
  if (courseFindings.length && !courseId && !venueId && !venueFindings.some((f) => f.field === "name")) {
    courseFindings.forEach((f) => refused.push({ index: raw.indexOf(f), field: `${f.type}.${f.field}`, reason: "Say which club this is first, with venue.name" }));
    courseFindings = [];
  }
  if (courseFindings.length && !courseId && venueId) {
    const which = await courseAt(db, venueId, courseFindings.find((f) => f.type === "course" && f.field === "name")?.value as string | undefined);
    if (which === "unclear") {
      courseFindings.forEach((f) => refused.push({ index: raw.indexOf(f), field: `${f.type}.${f.field}`, reason: "This club has several courses. Say which one with course.name" }));
      courseFindings = [];
    } else courseId = which;
  }
  const accepted = venueFindings.length + courseFindings.length;
  if (accepted === 0) {
    await finish(db, id, "nothing", raw.length ? `${raw.length} ${raw.length === 1 ? "value" : "values"} refused, none could be used` : "The agent found nothing useful", hash);
    return { accepted: 0, refused, proposals: [] };
  }

  const at = item.fetched_at!;
  const actor = `token:${tokenId}`;
  const record = await new RecordsRepo(db).create({
    source_id: source.id, url: item.url, title: item.title, fetched_at: at, content_hash: hash, contributor_hash: null, metadata_json: JSON.stringify({ read_by: "agent" }), integration_id: integration.id,
    idempotency_key: `agent:${id}:${hash}`, created_by: actor, is_fixture: source.kind === "fixture" ? 1 : 0,
  });
  const keys = courseId ? (await db.all<{ key: string }>("SELECT key FROM tee_sets WHERE course_id = ?", [courseId])).map((t) => t.key) : [];
  const teeKey = (name: string) => {
    const s = slug(name);
    if (keys.includes(s)) return s;
    // "White" on a page is the existing "white-men", as long as only one tee fits.
    const near = keys.filter((k) => k.startsWith(`${s}-`));
    return near.length === 1 ? near[0]! : s;
  };
  const target = (f: Finding): ClaimTarget => {
    switch (f.type) {
      case "tee_set": return { type: "tee_set", tee_key: teeKey(f.tee!) };
      case "hole": return { type: "hole", hole: f.hole! };
      case "hole_tee": return { type: "hole_tee", hole: f.hole!, tee_key: teeKey(f.tee!) };
      default: return { type: f.type };
    }
  };
  const claims = (list: Finding[]): ClaimInput[] => list.map((f) => ({ target: target(f), field: f.field, value: f.value, unit: f.unit ?? null, source_record_id: record.id, observed_at: at, evidence: (f.header ? `Hole ${f.hole} in: ` : "") + f.quote.trim() }));
  const named = (list: Finding[], type: string) => list.find((f) => f.type === type && f.field === "name")?.value;
  const site = new URL(item.url).hostname.replace(/^www\./, "");

  const proposals: string[] = [];
  if (venueFindings.length) {
    const p = await submitProposal(db, actor, "agent", { idempotency_key: `agent:${id}:${hash}:venue:${await said(venueFindings)}`, title: `${named(venueFindings, "venue") ?? "Club details"} (${site})`, root_type: "venue", root_id: venueId, claims: claims(venueFindings) });
    venueId = p.root_id;
    proposals.push(p.id);
  }
  if (courseFindings.length) {
    const p = await submitProposal(db, actor, "agent", { idempotency_key: `agent:${id}:${hash}:course:${await said(courseFindings)}`, title: `${named(courseFindings, "course") ?? named(venueFindings, "venue") ?? "Course"}: scorecard (${site})`, root_type: "course", root_id: courseId, venue_id: courseId ? null : venueId, claims: claims(courseFindings) });
    courseId = p.root_id;
    proposals.push(p.id);
  }
  // Pages linked from this one are about the same club and course.
  await db.run("UPDATE work_items SET venue_id = ?1, course_id = ?2 WHERE (id = ?3 AND (venue_id IS NOT ?1 OR course_id IS NOT ?2)) OR (parent_id = ?3 AND venue_id IS NULL)", [venueId, courseId, id]);
  await finish(db, id, "done", `${accepted} ${accepted === 1 ? "value" : "values"} sent for review${refused.length ? `, ${refused.length} refused` : ""}`, hash);
  // The hub's own reader keeps this on the page itself. For anyone else's agent it goes in the log.
  if (tokenId !== READER) await new AuditRepo(db).log(actor, "agent.read", "integration", integration.id, { url: item.url, accepted, refused: refused.length });
  return { accepted, refused, proposals };
}

/** Lets the agent check whether a course is already known. */
export async function findCourses(db: SqlDb, query: string) {
  const q = normaliseName(query);
  if (q.length < 2) throw badRequest("invalid_field", "Search for at least 2 letters");
  return db.all(
    `SELECT c.id, c.name, v.name AS venue, v.country_code AS country, c.status FROM courses c JOIN venues v ON v.id = c.venue_id
     WHERE c.normalised_name LIKE ? OR v.normalised_name LIKE ? ORDER BY c.normalised_name LIMIT 20`,
    [`%${q}%`, `%${q}%`],
  );
}

/** What the agent may report, in a form a model can follow. */
export const FIELD_GUIDE = Object.fromEntries(AGENT_TYPES.map((t) => [t, Object.fromEntries(Object.entries(FIELDS[t]).map(([k, d]) => [k, d.kind === "enum" ? d.options!.join(" | ") : d.kind === "length" ? "number, with unit yards or metres" : d.kind === "country" ? "two-letter country code" : d.kind === "int" ? "whole number" : d.kind]))]));

