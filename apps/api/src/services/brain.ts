/** Wedge's second brain: notes from other tools, searchable next to the golf data. Its own database. */
import type { Env } from "../env.js";
import { D1Adapter, type SqlDb } from "../lib/db.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { chunkJson, nowIso, sha256Hex } from "../lib/ids.js";

export const MAX_NOTES = 50;
const MAX_BODY = 200_000;
const ID = /^[a-z][a-z0-9_-]{1,30}:[a-z][a-z0-9_-]{1,30}:[^\s]{1,200}$/;
export interface NoteIn { id: string; title: string; body: string; url?: string | null; date?: string | null }
export interface Hit { id: string; shelf: string; shelf_name: string; kind: string; title: string; url: string | null; date: string | null; passage: string }

export function brainDb(env: Env): SqlDb {
  if (!env.BRAIN_DB) throw conflict("not_set_up", "The notes database isn't connected");
  return new D1Adapter(env.BRAIN_DB);
}

/** Keys and passwords get pasted into notes. They never belong in a search result. Each pattern reads a stretch of text once, so none can be made slow. */
export function redact(text: string): { text: string; found: number } {
  let found = 0;
  const cut = () => { found++; return "[removed]"; };
  const out = text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, cut)
    .replace(/\b(sk|pk|rk|whsec|ghp|gho|ghs|github_pat|glpat|xox[abeprs]|foundry_[a-z]+)[-_][A-Za-z0-9_-]{12,}/g, cut)
    .replace(/\bAIza[A-Za-z0-9_-]{30,}/g, cut).replace(/\b(AKIA|ASIA)[A-Z0-9]{16}\b/g, cut)
    .replace(/(?<![\w.-])[\w.-]{24,}/g, (run) => { const at = run.search(/eyJ[\w-]{10}/); return at >= 0 && run.indexOf(".", at + 13) > 0 ? run.slice(0, at) + cut() : run; })
    .replace(/[a-z0-9+]{0,20}:\/\/[^\s:/@]+:[^\s@/]+@/gi, cut)
    .replace(/\b(password|passwd|secret|api[ _-]?key|access[ _-]?token|bearer)(\s*(?:is|:|=)\s*|\s+)["'`]?(?=[^\s"'`]{0,200}\d)[^\s"'`,;]{8,}/gi, (_m, word: string, gap: string) => { found++; return `${word}${gap}[removed]`; });
  return { text: out, found };
}

export async function addNotes(db: SqlDb, shelf: { id: string; name: string; about: string }, raw: unknown, max = MAX_NOTES) {
  if (!/^[a-z][a-z0-9_-]{1,30}$/.test(shelf.id)) throw badRequest("invalid_field", "shelf needs an id in lower case");
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > max) throw badRequest("invalid_field", `Send between 1 and ${max} notes at a time`);
  let removed = 0;
  const now = nowIso();
  const notes = await Promise.all(raw.map(async (n: NoteIn, i) => {
    const fail = (why: string) => badRequest("invalid_field", `Note ${i + 1}: ${why}`);
    if (typeof n?.id !== "string" || !ID.test(n.id) || !n.id.startsWith(`${shelf.id}:`)) throw fail(`id must look like ${shelf.id}:kind:their-id`);
    if (typeof n.title !== "string" || !n.title.trim() || n.title.length > 300) throw fail("needs a title of up to 300 characters");
    if (typeof n.body !== "string" || !n.body.trim() || n.body.length > MAX_BODY) throw fail("needs some text, up to 200,000 characters");
    if (n.url != null && !/^https:\/\/\S{1,1900}$/.test(n.url)) throw fail("url must start with https://");
    if (n.date != null && Number.isNaN(Date.parse(n.date))) throw fail("date must be an ISO date");
    const [title, body] = [redact(n.title.trim()), redact(n.body)];
    removed += title.found + body.found;
    return { id: n.id, kind: n.id.split(":")[1]!, title: title.text, url: n.url ?? null, date: n.date?.slice(0, 10) ?? null, body: body.text, hash: await sha256Hex(JSON.stringify([title.text, body.text, n.url ?? null, n.date ?? null])) };
  }));
  await db.run("INSERT INTO shelves (id, name, about, synced_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET name = CASE ?5 WHEN '' THEN name ELSE ?5 END, about = CASE excluded.about WHEN '' THEN about ELSE excluded.about END, synced_at = excluded.synced_at", [shelf.id, shelf.name || shelf.id, shelf.about, now, shelf.name]);
  const g = (k: string) => `json_extract(value,'$.${k}')`;
  // Unchanged notes are left alone, so sending everything again costs next to nothing.
  let changes = 0;
  for (const part of chunkJson(notes)) changes += (await db.run(
    `INSERT INTO notes (id, shelf, kind, title, url, date, body, hash, updated_at) SELECT ${g("id")}, ?, ${["kind", "title", "url", "date", "body", "hash"].map(g).join(", ")}, ? FROM json_each(?) WHERE ${g("id")} NOT IN (SELECT match FROM kept_out) AND lower(${g("title")}) NOT IN (SELECT match FROM kept_out)
     ON CONFLICT(id) DO UPDATE SET title = excluded.title, url = excluded.url, date = excluded.date, body = excluded.body, hash = excluded.hash, updated_at = excluded.updated_at WHERE notes.hash <> excluded.hash`,
    [shelf.id, now, part],
  )).changes;
  return { received: notes.length, saved: changes > 0 ? "changed" : "unchanged", removed_secrets: removed };
}

const STOP = new Set("a an and are as at be by did do does for from had has have how i in is it its of on or our that the their them there they this to was we were what when where which who why will with you your about".split(" "));
/** Turns a question into a safe full-text search. Nothing typed is ever read as search syntax. */
export function toQuery(q: string, any = false): string {
  const words = [...new Set(q.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").match(/[\p{L}\p{N}]+/gu) ?? [])].slice(0, 20);
  const key = words.filter((w) => !STOP.has(w));
  return (key.length ? key : words).slice(0, 10).map((w) => `"${w}"${w.length > 3 ? "*" : ""}`).join(any ? " OR " : " ");
}

export async function searchNotes(db: SqlDb, o: { q: string; shelf?: string; kind?: string; limit?: number }): Promise<{ hits: Hit[]; loose: boolean }> {
  const limit = Math.min(Math.max(Math.trunc(o.limit ?? 20) || 20, 1), 50);
  const run = (match: string) => db.all<Hit>(
    `SELECT n.id, n.shelf, s.name AS shelf_name, n.kind, n.title, n.url, n.date, snippet(notes_fts, 1, char(2), char(3), ' … ', 40) AS passage, a.summary
     FROM notes_fts JOIN notes n ON n.n = notes_fts.rowid JOIN shelves s ON s.id = n.shelf LEFT JOIN note_ai a ON a.note_id = n.id AND a.hash = n.hash
     WHERE notes_fts MATCH ? AND (? = '' OR n.shelf = ?) AND (? = '' OR n.kind = ?) ORDER BY bm25(notes_fts, 6.0, 1.0), n.date DESC LIMIT ?`,
    [match, o.shelf ?? "", o.shelf ?? "", o.kind ?? "", o.kind ?? "", limit],
  );
  const match = toQuery(o.q);
  if (!match) return { hits: [], loose: false };
  const hits = await run(match);
  return hits.length || !match.includes(" ") ? { hits, loose: false } : { hits: await run(toQuery(o.q, true)), loose: true };
}

export async function readNote(db: SqlDb, id: string) {
  const n = await db.first("SELECT n.id, n.shelf, s.name AS shelf_name, n.kind, n.title, n.url, n.date, n.body, n.updated_at, a.summary, a.topics FROM notes n JOIN shelves s ON s.id = n.shelf LEFT JOIN note_ai a ON a.note_id = n.id AND a.hash = n.hash WHERE n.id = ?", [id]);
  if (!n) throw notFound("Note not found");
  return n;
}

/** Removes a note and stops it coming back when its system sends everything again. */
export async function keepOut(db: SqlDb, id: string, by: string) {
  if (!(await db.first("SELECT 1 FROM notes WHERE id = ?", [id]))) throw notFound("Note not found");
  await db.batch([{ sql: "INSERT OR IGNORE INTO kept_out (match, by, at) VALUES (?, ?, ?)", params: [id, by, nowIso()] }, { sql: "DELETE FROM notes WHERE id = ?", params: [id] }]);
}

export async function shelves(db: SqlDb) {
  return db.all<{ id: string; name: string; about: string; synced_at: string; notes: number; newest: string | null; kinds: string }>(
    "SELECT s.id, s.name, s.about, s.synced_at, COUNT(n.n) AS notes, MAX(n.date) AS newest, COALESCE(group_concat(DISTINCT n.kind), '') AS kinds FROM shelves s LEFT JOIN notes n ON n.shelf = s.id GROUP BY s.id ORDER BY notes DESC",
  );
}
/** Notes on one topic, newest first. */
export const notesOn = (db: SqlDb, topic: string) => db.all("SELECT n.id, n.shelf, s.name AS shelf_name, n.kind, n.title, n.url, n.date, a.summary FROM note_ai a JOIN notes n ON n.id = a.note_id JOIN shelves s ON s.id = n.shelf WHERE EXISTS (SELECT 1 FROM json_each(a.topics) t WHERE t.value = ?) ORDER BY n.date DESC, n.title LIMIT 100", [topic]);
export const recentNotes = (db: SqlDb) => db.all("SELECT n.id, n.shelf, s.name AS shelf_name, n.kind, n.title, n.url, n.date, a.summary FROM notes n JOIN shelves s ON s.id = n.shelf LEFT JOIN note_ai a ON a.note_id = n.id AND a.hash = n.hash WHERE n.date IS NOT NULL ORDER BY n.date DESC, n.title LIMIT 15");
