/**
 * Bulk venue imports. A file of venues from one approved source waits as a list until a person
 * publishes it. Publishing runs one part at a time, so it fits the Worker's limits and can be resumed.
 *
 * A venue that looks like one we already have is never merged by guesswork: a clear match gains the
 * new id and has its gaps filled, and a doubtful one is held back for a person. A venue already
 * linked to the source also has that source's own values brought up to date. Where another source
 * says something different, nothing changes and a person is shown both.
 */
import { checkFieldValue, FIELDS, type FieldMap, type VenueSnapshot } from "@hub/schema";
import { matchPlaces } from "@hub/matching";
import { compare, liveById, liveFor, type Live } from "./compare.js";
import type { SqlDb } from "../lib/db.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { nowIso, sha256Hex, stableStringify, uuidv7 } from "../lib/ids.js";
import { problem } from "../lib/problems.js";
import { venueKey } from "../lib/normalise.js";
import { auditStmt } from "../repo/audit.js";
import { SourcesRepo } from "../repo/sources.js";
import { assertSourceUsable } from "./guard.js";
import type { NewVenue } from "./link.js";

/** Small enough for one request's CPU and query limits. The upload page cuts files to this size. */
export const PART_SIZE = 40;
const MAX_PARTS = 2500;
const FACTS = ["holes_total", "opened_year", "designer", "driving_range", "opening_hours", "booking_url", "english_name"];
const WORDING = new Set(["name", "address", "locality", "region", "latitude", "longitude", "website", "postcode", "opening_hours", "booking_url", "english_name"]);
const SYSTEM_RE = /^[a-z][a-z0-9_]{1,30}$/;

export interface VenueRow {
  /** Their id for the venue, e.g. { system: "overture", value: "..." }. */
  id: { system: string; value: string };
  values: Record<string, string | number>;
  /** Only adds to a venue we already have. For lists that can't vouch for a venue still being there. */
  only_known?: true;
}

export interface BatchRow {
  id: string; source_id: string; source_record_id: string; title: string; source_name: string; licence: string;
  state: "uploading" | "needs_review" | "publishing" | "done" | "rejected";
  parts: number; venues: number; published: number; linked: number; changed: number; held: number;
  created_by: string; created_at: string; decided_by: string | null; decided_at: string | null; note: string | null;
}

export async function getBatch(db: SqlDb, id: string): Promise<BatchRow> {
  const b = await db.first<BatchRow>("SELECT b.*, s.name AS source_name, s.licence FROM import_batches b JOIN sources s ON s.id = b.source_id WHERE b.id = ?", [id]);
  if (!b) throw notFound("Import not found");
  return b;
}

/** Every value is checked against the field registry, exactly as a single proposal is. */
export function checkVenueRows(rows: unknown): VenueRow[] {
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > PART_SIZE) throw badRequest("invalid_rows", `Send between 1 and ${PART_SIZE} venues at a time`);
  const seen = new Set<string>();
  return rows.map((r: VenueRow, i) => {
    const fail = (why: string) => badRequest("invalid_rows", `Venue ${i + 1}: ${why}`);
    if (typeof r?.id?.system !== "string" || !SYSTEM_RE.test(r.id.system) || typeof r.id.value !== "string" || !r.id.value || r.id.value.length > 100) throw fail("needs an id with a system and a value");
    if (seen.has(`${r.id.system}:${r.id.value}`)) throw fail("has the same id as another one in this part");
    seen.add(`${r.id.system}:${r.id.value}`);
    if (!r.values || typeof r.values !== "object") throw fail("has no values");
    const values: VenueRow["values"] = {};
    for (const [field, v] of Object.entries(r.values)) {
      if (!Object.hasOwn(FIELDS.venue, field)) throw fail(`"${field}" isn't a venue field`);
      const check = checkFieldValue("venue", field, v, null);
      if (!check.ok) throw fail(check.error ?? `${field} isn't valid`);
      values[field] = v;
    }
    for (const need of ["name", "country_code", "latitude", "longitude"]) if (values[need] === undefined) throw fail(`${need} is missing`);
    return { id: { system: r.id.system, value: r.id.value }, values, ...(r.only_known === true ? { only_known: true as const } : {}) };
  });
}

export async function createBatch(db: SqlDb, actor: string, b: { source_id: string; title: string; url: string | null; fetched_at: string; file_hash: string; parts: number }): Promise<{ id: string; created: boolean; state: string }> {
  const source = assertSourceUsable(await new SourcesRepo(db).get(b.source_id), "publish");
  if (!Number.isInteger(b.parts) || b.parts < 1 || b.parts > MAX_PARTS) throw badRequest("invalid_field", `parts must be between 1 and ${MAX_PARTS}`);
  const old = await db.first<{ id: string; state: string }>("SELECT id, state FROM import_batches WHERE file_hash = ?", [b.file_hash]);
  if (old) return { id: old.id, created: false, state: old.state };
  const [id, record, now] = [uuidv7(), uuidv7(), nowIso()];
  const fixture = source.kind === "fixture" ? 1 : 0;
  await db.batch([
    {
      sql: `INSERT INTO source_records (id, source_id, url, title, fetched_at, content_hash, idempotency_key, created_by, created_at, is_fixture) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [record, source.id, b.url, b.title, b.fetched_at, b.file_hash, `import:${b.file_hash}`, actor, now, fixture],
    },
    {
      sql: `INSERT INTO import_batches (id, source_id, source_record_id, title, file_hash, state, parts, created_by, created_at) VALUES (?, ?, ?, ?, ?, 'uploading', ?, ?, ?)`,
      params: [id, source.id, record, b.title, b.file_hash, b.parts, actor, now],
    },
    auditStmt(actor, "import.created", "source", source.id, { import_id: id, title: b.title }),
  ]);
  return { id, created: true, state: "uploading" };
}

export async function addPart(db: SqlDb, id: string, part: number, rows: unknown): Promise<{ state: string }> {
  const b = await getBatch(db, id);
  if (b.state !== "uploading") throw conflict("not_open", "This import has already been sent");
  if (!Number.isInteger(part) || part < 1 || part > b.parts) throw badRequest("invalid_field", `part must be between 1 and ${b.parts}`);
  const checked = checkVenueRows(rows);
  await db.run("INSERT INTO import_parts (batch_id, part, rows_json) VALUES (?, ?, ?) ON CONFLICT(batch_id, part) DO UPDATE SET rows_json = excluded.rows_json", [id, part, JSON.stringify(checked)]);
  if (part < b.parts) return { state: "uploading" };
  const got = await db.first<{ n: number; v: number }>("SELECT COUNT(*) AS n, SUM(json_array_length(rows_json)) AS v FROM import_parts WHERE batch_id = ?", [id]);
  if (got!.n !== b.parts) throw conflict("parts_missing", `${b.parts - got!.n} parts of the file are missing. Send it again.`);
  await db.run("UPDATE import_batches SET state = 'needs_review', venues = ? WHERE id = ?", [got!.v, id]);
  return { state: "needs_review" };
}

export async function batchSample(db: SqlDb, id: string) {
  // Rows from the start, middle and end, so a problem further down has a chance of being seen.
  const b = await getBatch(db, id);
  const parts = [...new Set([1, Math.ceil(b.parts / 4), Math.ceil(b.parts / 2), Math.ceil((b.parts * 3) / 4), b.parts])];
  const rows = await db.all<{ rows_json: string }>("SELECT rows_json FROM import_parts WHERE batch_id = ? AND part IN (SELECT value FROM json_each(?)) ORDER BY part", [id, JSON.stringify(parts)]);
  const held = await db.all<{ held_json: string }>("SELECT held_json FROM import_parts WHERE batch_id = ? AND held_json IS NOT NULL LIMIT 20", [id]);
  return { sample: rows.flatMap((r) => (JSON.parse(r.rows_json) as VenueRow[]).slice(0, 5)), held: held.flatMap((h) => JSON.parse(h.held_json) as unknown[]).slice(0, 100) };
}

/** New versions of venues we already have. A version someone else just published makes the whole part fail and run again. */
function changedStmts(actor: string, now: string, note: string, fixture: number, rows: string) {
  const g = (k: string) => `json_extract(j.value,'$.${k}')`;
  const cols: [string, string][] = [["name", "name"], ["normalised_name", "n"], ...["country_code", "region", "locality", "address", "postcode", "latitude", "longitude", "website", "phone", ...FACTS].map((c) => [c, c] as [string, string])];
  return [
    {
      sql: `INSERT INTO publications (id, root_type, root_id, version, snapshot_json, snapshot_hash, published_by, published_at, note, is_fixture)
            SELECT ${g("id")}, 'venue', ${g("root")}, ${g("version")}, ${g("json")}, ${g("hash")}, ?, ?, ?, ? FROM json_each(?) j`,
      params: [actor, now, note, fixture, rows],
    },
    { sql: `UPDATE published_heads SET updated_at = ?, publication_id = (SELECT ${g("id")} FROM json_each(?) j WHERE ${g("root")} = published_heads.root_id) WHERE root_type = 'venue' AND root_id IN (SELECT ${g("root")} FROM json_each(?) j)`, params: [now, rows, rows] },
    { sql: `UPDATE venues SET ${cols.map(([c, k]) => `${c} = COALESCE(${g(`set.${k}`)}, venues.${c})`).join(", ")}, updated_at = ? FROM json_each(?) j WHERE venues.id = ${g("root")}`, params: [now, rows] },
  ];
}

/** What public lists get wrong: flags and thumbs in names, and Korean or British numbers written as if they were American. */
export function tidyRow(row: VenueRow): VenueRow {
  const { phone, ...values } = row.values;
  const name = String(values.name).replace(/[\p{Extended_Pictographic}\u{1f3fb}-\u{1f3ff}\ufe0f\u200d]/gu, (c) => (/[©®™]/.test(c) ? c : " ")).replace(/\s+/g, " ").trim();
  // Every real number in +1 countries has an area code from 2 to 9.
  const wrong = /^\+1[01]/.test(String(phone ?? ""));
  return { ...row, values: { ...values, name: name || values.name!, ...(phone !== undefined && !wrong && { phone }) } };
}

const OTHER_SPORTS = /(dis[ck]|frisbee|swin|soccer|voetbal|boeren|farmer|bauernhof|fu(ß|ss)ball|fotballs?|fotbolls?|(?<!winged )\bfoot)[ -]?golf|\bdisc course|フリスビーゴルフ|ディスクゴルフ|グラウ?ンド[・･\s]*ゴルフ|(マレット|パーク)\s*ゴルフ|디스크\s?골프|(?<!에스)파크\s?골프(?=장|클럽|협회|$)/giu;
/** Disc golf, foot golf, swin golf, Japan's ground golf and Korea's park golf aren't golf, unless the name says golf as well. */
export function isOtherSport(name: string): boolean {
  const rest = name.replace(OTHER_SPORTS, " ");
  return rest !== name && !/\bgolf\b|ゴルフ|골프/iu.test(rest);
}

/** Publishes the next part. Call until done. A part either publishes whole or not at all. */
export async function publishNextPart(db: SqlDb, actor: string, id: string, added?: (venues: NewVenue[]) => Promise<unknown>): Promise<BatchRow> {
  const b = await getBatch(db, id);
  if (b.state !== "needs_review" && b.state !== "publishing") throw conflict("not_open", `This import is ${b.state === "done" ? "already published" : b.state}`);
  const source = assertSourceUsable(await new SourcesRepo(db).get(b.source_id), "publish");
  const next = await db.first<{ part: number; rows_json: string }>("SELECT part, rows_json FROM import_parts WHERE batch_id = ? AND done = 0 ORDER BY part LIMIT 1", [id]);
  const now = nowIso();
  if (!next) {
    await db.run("UPDATE import_batches SET state = 'done' WHERE id = ?", [id]);
    return getBatch(db, id);
  }
  const record = (await db.first<{ fetched_at: string; is_fixture: number }>("SELECT fetched_at, is_fixture FROM source_records WHERE id = ?", [b.source_record_id]))!;
  const rows = (JSON.parse(next.rows_json) as VenueRow[]).map(tidyRow).filter((r) => !isOtherSport(String(r.values.name)));

  const live = await liveFor(db, rows);
  const known = new Set((await db.all<{ k: string }>(
    `SELECT system || ':' || value AS k FROM external_ids WHERE status = 'linked' AND (system, value) IN (SELECT json_extract(value,'$.system'), json_extract(value,'$.value') FROM json_each(?))`,
    [JSON.stringify(rows.map((r) => r.id))],
  )).map((r) => r.k));
  const todo = rows.filter((r) => !known.has(`${r.id.system}:${r.id.value}`));
  const held: unknown[] = [];
  const said = (row: VenueRow, field: string) => ({
    value: row.values[field]!, unit: null, claim_id: `import:${id}:${row.id.value}:${field}`, source_id: source.id, source_name: source.name, licence: source.licence, observed_at: record.fetched_at, approved_by: actor, approved_at: now,
  });
  const changed: { id: string; root: string; version: number; json: string; hash: string; set: VenueRow["values"] & { n?: string } }[] = [];
  const improve = async (row: VenueRow, l: Live | undefined, first = false) => {
    if (!l || changed.some((c) => c.root === l.venue)) return;
    // The first time two lists meet, only gaps are filled. Names, addresses, postcodes, pins and web addresses always differ a little, so those aren't raised.
    const d = compare(l.snapshot, row.values, first ? "" : source.id);
    if (first) d.clash = d.clash.filter((c) => !WORDING.has(c.field));
    if (d.clash.length) held.push({ row, like: { id: l.venue, name: l.snapshot.fields.name?.value ?? null }, clash: d.clash });
    if (!Object.keys(d.set).length) return;
    const json = stableStringify({ ...l.snapshot, fields: { ...l.snapshot.fields, ...Object.fromEntries(Object.keys(d.set).map((f) => [f, said(row, f)])) } } satisfies VenueSnapshot);
    changed.push({ id: uuidv7(), root: l.venue, version: l.version + 1, json, hash: await sha256Hex(json), set: { ...d.set, ...(d.set.name || d.set.english_name ? { n: venueKey(d.set.name ?? l.snapshot.fields.name?.value, d.set.english_name ?? l.snapshot.fields.english_name?.value) ?? undefined } : {}) } });
  };
  for (const row of rows) await improve(row, live.get(`${row.id.system}:${row.id.value}`));

  // Each row looks around itself, because an API's records can be in any order.
  const around = todo.length
    ? await db.all<{ row: number; id: string; name: string | null; english: string | null; lat: number; lon: number }>(
        `SELECT j.key AS row, v.id, v.name, v.english_name AS english, v.latitude AS lat, v.longitude AS lon FROM json_each(?) j CROSS JOIN venues v INDEXED BY venues_place
         WHERE v.latitude BETWEEN json_extract(j.value,'$[0]') - 0.03 AND json_extract(j.value,'$[0]') + 0.03 AND v.longitude BETWEEN json_extract(j.value,'$[1]') - 0.06 AND json_extract(j.value,'$[1]') + 0.06
         AND NOT EXISTS (SELECT 1 FROM external_ids e WHERE e.entity_type = 'venue' AND e.entity_id = v.id AND e.status = 'linked' AND e.system = ?)`,
        [JSON.stringify(todo.map((r) => [r.values.latitude, r.values.longitude])), todo[0]!.id.system],
      )
    : [];

  const fresh: { id: string; row: VenueRow; json: string; hash: string }[] = [];
  const links: { venue: string; row: VenueRow; score: number; reasons: string[] }[] = [];
  for (const [n, row] of todo.entries()) {
    const near = around.filter((v) => v.row === n);
    const place = { name: String(row.values.name), english: row.values.english_name as string | undefined, lat: row.values.latitude as number, lon: row.values.longitude as number };
    const best = near.map((v) => ({ v, m: matchPlaces(place, v) })).filter((x) => x.m.verdict !== "different").sort((x, y) => Number(y.m.verdict === "same") - Number(x.m.verdict === "same") || y.m.score - x.m.score)[0];
    if (best?.m.verdict === "same") { links.push({ venue: best.v.id, row, score: best.m.score, reasons: best.m.reasons }); continue; }
    if (best) { held.push({ row, like: { id: best.v.id, name: best.v.name }, reasons: best.m.reasons }); continue; }
    if (row.only_known) continue;
    const venue = uuidv7();
    const fields: FieldMap = Object.fromEntries(Object.keys(row.values).map((field) => [field, said(row, field)]));
    const json = stableStringify({ kind: "venue", id: venue, fields } satisfies VenueSnapshot);
    fresh.push({ id: venue, row, json, hash: await sha256Hex(json) });
  }

  const matched = await liveById(db, links.map((l) => l.venue));
  for (const l of links) await improve(l.row, matched.get(l.venue), true);

  const venues = JSON.stringify(fresh.map((f) => ({ id: f.id, n: venueKey(f.row.values.name, f.row.values.english_name), ...f.row.values })));
  const pubs = JSON.stringify(fresh.map((f) => ({ id: uuidv7(), root: f.id, json: f.json, hash: f.hash })));
  const ids = JSON.stringify([
    ...fresh.map((f) => ({ id: uuidv7(), venue: f.id, ...f.row.id, score: 1, reasons: "added by this import" })),
    ...links.map((l) => ({ id: uuidv7(), venue: l.venue, ...l.row.id, score: l.score, reasons: l.reasons.join(", ") })),
  ]);
  const g = (k: string) => `json_extract(value,'$.${k}')`;
  const stmts = [
    // Fails, and undoes the whole part, if another click already did this one.
    { sql: "INSERT INTO import_parts (batch_id, part, rows_json, done) SELECT batch_id, part, rows_json, 1 FROM import_parts WHERE batch_id = ? AND part = ? AND done = 1", params: [id, next.part] },
    {
      sql: `INSERT INTO venues (id, status, name, normalised_name, country_code, region, locality, address, postcode, latitude, longitude, website, phone, ${FACTS.join(", ")}, is_fixture, created_at, updated_at)
            SELECT ${["id"].map(g)}, 'published', ${["name", "n", "country_code", "region", "locality", "address", "postcode", "latitude", "longitude", "website", "phone", ...FACTS].map(g).join(", ")}, ?, ?, ? FROM json_each(?)`,
      params: [record.is_fixture, now, now, venues],
    },
    {
      sql: `INSERT INTO publications (id, root_type, root_id, version, snapshot_json, snapshot_hash, published_by, published_at, note, is_fixture)
            SELECT ${g("id")}, 'venue', ${g("root")}, 1, ${g("json")}, ${g("hash")}, ?, ?, ?, ? FROM json_each(?)`,
      params: [actor, now, b.title, record.is_fixture, pubs],
    },
    { sql: `INSERT INTO published_heads (root_type, root_id, publication_id, updated_at) SELECT 'venue', ${g("root")}, ${g("id")}, ? FROM json_each(?)`, params: [now, pubs] },
    {
      sql: `INSERT INTO external_ids (id, entity_type, entity_id, system, value, method, score, reasons, linked_by, linked_at)
            SELECT ${g("id")}, 'venue', ${g("venue")}, ${g("system")}, ${g("value")}, 'auto', ${g("score")}, ${g("reasons")}, ?, ? FROM json_each(?)`,
      params: [actor, now, ids],
    },
    ...(changed.length ? changedStmts(actor, now, b.title, record.is_fixture, JSON.stringify(changed)) : []),
    { sql: "UPDATE import_parts SET done = 1, held_json = ? WHERE batch_id = ? AND part = ?", params: [held.length ? JSON.stringify(held) : null, id, next.part] },
    {
      sql: `UPDATE import_batches SET published = published + ?, linked = linked + ?, changed = changed + ?, held = held + ?, decided_by = COALESCE(decided_by, ?), decided_at = COALESCE(decided_at, ?),
            state = CASE WHEN EXISTS (SELECT 1 FROM import_parts WHERE batch_id = ? AND done = 0) THEN 'publishing' ELSE 'done' END WHERE id = ?`,
      params: [fresh.length, links.length, changed.length, held.length, actor, now, id, id],
    },
    ...(next.part === 1 ? [auditStmt(actor, "import.published", "source", source.id, { import_id: id, title: b.title, venues: b.venues })] : []),
  ];
  try {
    await db.batch(stmts);
  } catch (e) {
    if (!(e instanceof Error && /UNIQUE/i.test(e.message))) throw e;
    // Fine if someone else published this part first. Otherwise something changed underneath it, and it can be tried again.
    if (!(await db.first("SELECT 1 AS x FROM import_parts WHERE batch_id = ? AND part = ? AND done = 1", [id, next.part]))) throw conflict("changed_meanwhile", "Something else changed one of these venues at the same moment.");
    return getBatch(db, id);
  }
  // The venues are live by now. If matching them up elsewhere fails, that's no reason to say publishing did.
  await added?.(fresh.map((f) => ({ id: f.id, name: String(f.row.values.name), english: f.row.values.english_name as string | undefined, lat: f.row.values.latitude as number, lon: f.row.values.longitude as number }))).catch((e: unknown) => problem("autopilot", "New venues weren't matched to golfapi.io or their maps", e));
  return getBatch(db, id);
}

export async function rejectBatch(db: SqlDb, actor: string, id: string, note: string | null) {
  const b = await getBatch(db, id);
  if (b.state !== "needs_review" && b.state !== "uploading") throw conflict("not_open", "Only an import that hasn't started publishing can be rejected");
  await db.batch([
    { sql: "UPDATE import_batches SET state = 'rejected', decided_by = ?, decided_at = ?, note = ? WHERE id = ?", params: [actor, nowIso(), note, id] },
    { sql: "DELETE FROM import_parts WHERE batch_id = ?", params: [id] },
    auditStmt(actor, "import.rejected", "source", b.source_id, { import_id: id, title: b.title, note }),
  ]);
}
