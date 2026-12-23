/**
 * Turns notes (JSON lines: id, title, body, url, date) into SQL for hub_brain, for a first load
 * too big to send through /intake/notes by hand. Run it with the same checks the hub uses:
 *
 * npx esbuild scripts/notes-file.mjs --bundle --platform=node --format=esm --outfile=dist/notes-file.mjs
 * node dist/notes-file.mjs <notes.jsonl> <out.sql> <shelf id> <shelf name> <about>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { addNotes } from "../src/services/brain.ts";

const [, , from, to, id, name, about] = process.argv;
const q = (v) => (v == null ? "NULL" : `'${String(v).replaceAll("'", "''")}'`);
const PIECE = 60_000; // D1 takes statements up to 100 KB
const out = [];
let removed = 0;
/** Stands in for the database and writes down what the hub would have saved. */
const db = {
  run: async (_sql, params) => {
    const rows = params.length === 3 ? JSON.parse(params[2]) : null;
    if (!rows) { if (!out.length) out.push(`INSERT INTO shelves (id, name, about, synced_at) VALUES (${[id, name, about, params[3]].map(q).join(", ")}) ON CONFLICT(id) DO UPDATE SET synced_at = excluded.synced_at;`); return { changes: 1 }; }
    for (const n of rows) {
      const pieces = [];
      for (let i = 0; i < n.body.length;) {
        // Never cut a character in half, and count bytes rather than characters.
        let end = Math.min(n.body.length, i + PIECE);
        while (Buffer.byteLength(q(n.body.slice(i, end))) > PIECE) end = i + Math.floor((end - i) * 0.8);
        if (end < n.body.length && /[\uD800-\uDBFF]/.test(n.body[end - 1])) end--;
        pieces.push(n.body.slice(i, end));
        i = end;
      }
      // A long note goes in piece by piece, so start it afresh in case this file runs twice.
      if (pieces.length > 1) out.push(`DELETE FROM notes WHERE id = ${q(n.id)};`);
      out.push(`INSERT INTO notes (id, shelf, kind, title, url, date, body, hash, updated_at) VALUES (${[n.id, id, n.kind, n.title, n.url, n.date, pieces[0], n.hash, params[1]].map(q).join(", ")}) ON CONFLICT(id) DO UPDATE SET title = excluded.title, url = excluded.url, date = excluded.date, body = excluded.body, hash = excluded.hash, updated_at = excluded.updated_at WHERE notes.hash <> excluded.hash;`);
      out.push(...pieces.slice(1).map((p) => `UPDATE notes SET body = body || ${q(p)} WHERE id = ${q(n.id)};`));
    }
    return { changes: rows.length };
  },
};
const notes = readFileSync(from, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
for (let i = 0; i < notes.length; i += 50) removed += (await addNotes(db, { id, name, about }, notes.slice(i, i + 50))).removed_secrets;
writeFileSync(to, out.join("\n") + "\n", { mode: 0o600 });
console.log({ notes: notes.length, statements: out.length, removed_secrets: removed, longest: Math.max(...notes.map((n) => n.body.length)) });
