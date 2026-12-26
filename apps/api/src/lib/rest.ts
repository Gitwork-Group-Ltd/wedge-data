/** Lets a job that found nothing to do skip looking for a while. Looking costs reads, and the timers run hundreds of times a day. */
import type { SqlDb } from "./db.js";
import { nowIso } from "./ids.js";

const key = (what: string) => `rest:${what}`;
export async function resting(db: SqlDb, what: string, minutes: number): Promise<boolean> {
  const r = await db.first<{ at: string }>("SELECT at FROM kept_answers WHERE k = ?", [key(what)]);
  return !!r && Date.now() - Date.parse(r.at) < minutes * 60_000;
}
export const rest = (db: SqlDb, what: string) => db.run("INSERT INTO kept_answers (k, json, at) VALUES (?, '{}', ?) ON CONFLICT(k) DO UPDATE SET at = excluded.at", [key(what), nowIso()]);
