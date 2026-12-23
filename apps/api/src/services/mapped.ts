/**
 * Imports an API or data file directly, using a mapping a person checked. No AI is involved.
 * One page per step, so it fits the Worker's limits and carries on where it stopped. What comes out
 * is a list for a person to check, holding only what's new or different.
 */
import { applyMapping, applyNotes, nextUrl, readBody, shapeOf, type MappedRow, type Mapping, type Shape } from "@hub/schema";
import type { Env } from "../env.js";
import type { SqlDb, Stmt } from "../lib/db.js";
import { conflict, HttpError } from "../lib/errors.js";
import { chunkJson, nowIso, sha256Hex, uuidv7 } from "../lib/ids.js";
import { IntegrationsRepo, type IntegrationRow } from "../repo/integrations.js";
import { SourcesRepo } from "../repo/sources.js";
import { addNotes, brainDb } from "./brain.js";
import { compare, liveFor } from "./compare.js";
import { fetchFor, type Fetched } from "./fetcher.js";
import { assertSourceUsable } from "./guard.js";
import { PART_SIZE } from "./imports.js";

const MAX_PAGES = 1000;
interface Sync { batch: string; record: string; url: string; page: number; parts: number; rows: number; read: number; skipped: Record<string, number>; hash: string }
export interface StepResult { ok: boolean; queued: number; detail: string; more?: boolean; wait?: boolean; import_id?: string }

/** Looks at an address and says what's there. Nothing is stored. */
export async function look(env: Env, db: SqlDb, i: IntegrationRow): Promise<Shape | { error: string; wait: boolean }> {
  const r = await fetchFor(env, db, i, i.url!);
  if (!r.ok) return { error: r.detail, wait: r.wait === true };
  if (r.cut) return { error: "The answer is too big to read in one go. If it has pages, ask for fewer at a time.", wait: false };
  return shapeOf(r.text, r.type, r.url);
}

/** The next page to read. An address that can't be used ends the run, so it never gets stuck on it. */
async function read(env: Env, db: SqlDb, i: IntegrationRow, url: string): Promise<Fetched> {
  try { return await fetchFor(env, db, i, url, { nextPage: url !== i.url }); } catch (e) {
    if (e instanceof HttpError) return { ok: false, detail: e.message };
    throw e;
  }
}

async function abandon(db: SqlDb, i: IntegrationRow, s: Sync | null) {
  const stmts: Stmt[] = [{ sql: "UPDATE integrations SET sync_json = NULL WHERE id = ?", params: [i.id] }];
  if (s) stmts.push(
    { sql: "DELETE FROM import_parts WHERE batch_id = ?", params: [s.batch] },
    { sql: "DELETE FROM import_batches WHERE id = ? AND state = 'uploading'", params: [s.batch] },
    { sql: "DELETE FROM source_records WHERE id = ?", params: [s.record] },
  );
  await db.batch(stmts);
}

export async function step(env: Env, db: SqlDb, i: IntegrationRow, m: Mapping): Promise<StepResult> {
  const source = assertSourceUsable(await new SourcesRepo(db).get(i.source_id), "publish");
  let s = i.sync_json ? (JSON.parse(i.sync_json) as Sync) : null;
  if (!s) {
    const open = await db.first<{ id: string }>("SELECT b.id FROM import_batches b JOIN source_records r ON r.id = b.source_record_id WHERE r.integration_id = ? AND b.state IN ('needs_review','publishing') LIMIT 1", [i.id]);
    if (open) throw conflict("list_waiting", "The last list from this one is still waiting to be checked");
  }
  const url = s?.url ?? i.url!;
  const got = await read(env, db, i, url);
  if (!got.ok) {
    if (got.wait) return { ok: false, queued: 0, detail: got.detail, more: true, wait: true };
    await abandon(db, i, s);
    return { ok: false, queued: 0, detail: got.detail };
  }
  const data = got.cut ? null : readBody(got.text, got.type);
  if (!data) {
    await abandon(db, i, s);
    return { ok: false, queued: 0, detail: got.cut ? "The answer is too big to read in one go" : "It no longer answers with data the hub can read" };
  }
  const now = nowIso();
  const { rows, skipped, total } = applyMapping(data.body, m);
  if (!s && total > 0 && !rows.length) return { ok: false, queued: 0, detail: `None of the ${total} records could be used: ${[...new Set(skipped.map((x) => x.why))].join(", ")}. Check the fields.` };

  const fresh = !s;
  s ??= { batch: uuidv7(), record: uuidv7(), url, page: 1, parts: 0, rows: 0, read: 0, skipped: {}, hash: "" };
  const live = await liveFor(db, rows);
  const news: MappedRow[] = [];
  // Remembered by what would change, so the same row counts again once the venue is linked.
  const marks: unknown[] = [];
  for (const r of rows) {
    const l = live.get(`${r.id.system}:${r.id.value}`);
    const d = l && compare(l.snapshot, r.values, source.id);
    if (d && !Object.keys(d.set).length && !d.clash.length) continue;
    news.push(r);
    marks.push(d ? [r.id, d] : r);
  }
  const stmts: Stmt[] = [];
  if (fresh) stmts.push(
    { sql: `INSERT INTO source_records (id, source_id, url, title, fetched_at, idempotency_key, created_by, created_at, integration_id, is_fixture) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, params: [s.record, source.id, i.url, i.name, now, `sync:${s.record}`, `integration:${i.id}`, now, i.id, source.kind === "fixture" ? 1 : 0] },
    { sql: `INSERT INTO import_batches (id, source_id, source_record_id, title, file_hash, state, parts, created_by, created_at) VALUES (?, ?, ?, ?, ?, 'uploading', 1, ?, ?)`, params: [s.batch, source.id, s.record, `${i.name}, ${new Date(now).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}`, `sync:${s.batch}`, `integration:${i.id}`, now] },
  );
  const parts: { part: number; rows: string }[] = [];
  for (let k = 0; k < news.length; k += PART_SIZE) parts.push({ part: ++s.parts, rows: JSON.stringify(news.slice(k, k + PART_SIZE)) });
  for (const p of chunkJson(parts)) stmts.push({ sql: "INSERT INTO import_parts (batch_id, part, rows_json) SELECT ?, json_extract(value,'$.part'), json_extract(value,'$.rows') FROM json_each(?)", params: [s.batch, p] });
  s.rows += news.length;
  s.read += total;
  for (const x of skipped) s.skipped[x.why] = (s.skipped[x.why] ?? 0) + 1;
  if (news.length) s.hash = await sha256Hex(s.hash + JSON.stringify(marks));

  const next = s.page < MAX_PAGES ? nextUrl(data.body, m, url, s.page, total) : null;
  if (next) {
    Object.assign(s, { url: next, page: s.page + 1 });
    stmts.push({ sql: "UPDATE integrations SET sync_json = ? WHERE id = ?", params: [JSON.stringify(s), i.id] });
    await db.batch(stmts);
    return { ok: true, queued: s.rows, detail: `Page ${s.page - 1} read, ${s.read.toLocaleString("en-GB")} records so far`, more: true };
  }

  const missed = Object.entries(s.skipped).map(([why, n]) => `${n.toLocaleString("en-GB")} with ${why}`).join(", ");
  const tail = missed ? `. Skipped ${missed}` : "";
  // The same differences as last time have already been put to someone.
  const hash = `sync:${i.id}:${s.hash}`;
  const seen = s.rows ? await db.first("SELECT 1 AS x FROM import_batches WHERE file_hash = ?", [hash]) : true;
  if (seen) {
    if (stmts.length) await db.batch(stmts);
    await abandon(db, i, s);
    return { ok: true, queued: 0, detail: `Nothing new in ${s.read.toLocaleString("en-GB")} records${tail}` };
  }
  await db.batch([
    ...stmts,
    { sql: "UPDATE import_batches SET state = 'needs_review', parts = ?, venues = ?, file_hash = ? WHERE id = ?", params: [s.parts, s.rows, hash, s.batch] },
    { sql: "UPDATE source_records SET content_hash = ? WHERE id = ?", params: [s.hash, s.record] },
    { sql: "UPDATE integrations SET sync_json = NULL WHERE id = ?", params: [i.id] },
  ]);
  return { ok: true, queued: s.rows, detail: `${s.rows.toLocaleString("en-GB")} new or changed out of ${s.read.toLocaleString("en-GB")}, ready to check${tail}`, import_id: s.batch };
}

interface NoteSync { url: string; page: number; read: number; kept: number; skipped: Record<string, number> }

/** Notes skip the checking list: they're private, and never part of the golf data. */
export async function stepNotes(env: Env, db: SqlDb, i: IntegrationRow, m: Mapping): Promise<StepResult> {
  assertSourceUsable(await new SourcesRepo(db).get(i.source_id), "ai");
  const s: NoteSync = i.sync_json ? JSON.parse(i.sync_json) : { url: i.url!, page: 1, read: 0, kept: 0, skipped: {} };
  const save = (v: string | null) => db.run("UPDATE integrations SET sync_json = ? WHERE id = ?", [v, i.id]);
  const stop = async (detail: string): Promise<StepResult> => { await save(null); return { ok: false, queued: 0, detail }; };
  const got = await read(env, db, i, s.url);
  if (!got.ok) return got.wait ? { ok: false, queued: 0, detail: got.detail, more: true, wait: true } : stop(got.detail);
  const data = got.cut ? null : readBody(got.text, got.type);
  if (!data) return stop(got.cut ? "The answer is too big to read in one go. Ask for fewer at a time." : "It no longer answers with data the hub can read");
  const { rows, skipped, total } = applyNotes(data.body, m);
  for (const x of skipped) s.skipped[x.why] = (s.skipped[x.why] ?? 0) + 1;
  if (s.page === 1 && total > 0 && !rows.length) return stop(`None of the ${total} records could be used: ${Object.keys(s.skipped).join(", ")}. Check the fields.`);
  if (rows.length) await addNotes(brainDb(env), { id: m.system, name: i.name.slice(0, 60), about: "" }, rows, rows.length);
  s.read += total;
  s.kept += rows.length;
  const next = s.page < MAX_PAGES ? nextUrl(data.body, m, s.url, s.page, total) : null;
  if (next) {
    await save(JSON.stringify({ ...s, url: next, page: s.page + 1 }));
    return { ok: true, queued: s.kept, detail: `Page ${s.page} read, ${s.read.toLocaleString("en-GB")} records so far`, more: true };
  }
  await save(null);
  const missed = Object.entries(s.skipped).map(([why, n]) => `${n.toLocaleString("en-GB")} with ${why}`).join(", ");
  return { ok: true, queued: s.kept, detail: `${s.kept.toLocaleString("en-GB")} ${s.kept === 1 ? "note" : "notes"} up to date${missed ? `. Skipped ${missed}` : ""}` };
}

/** Runs one step and records how it went, unless there's more to come. */
export async function runStep(env: Env, db: SqlDb, i: IntegrationRow, m: Mapping): Promise<StepResult> {
  const r = await (m.entity === "note" ? stepNotes : step)(env, db, i, m);
  if (!r.more) await new IntegrationsRepo(db).recordRun(i.id, r.ok, r.detail);
  return r;
}
