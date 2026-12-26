/**
 * What the hub has read and written today, against the free plan's limits: 5 million rows read and 100,000
 * written. Past either, Cloudflare refuses everything until midnight UTC, sign-in included. So the timers stop
 * well before that, and what's left is for people and the apps that depend on us.
 */
import type { SqlDb } from "./db.js";

export const LIMIT = { reads: 5_000_000, writes: 100_000 };
/** Where the timers stop. Publishing does nearly all the writing, so it stops first and the light jobs carry on for longer. */
export const STOP = { reads: 3_500_000, writes: 88_000, publishing: 70_000 };
const today = () => new Date().toISOString().slice(0, 10);
/** Too few to be worth a write of its own. They're added to the next lot. */
const SMALL = 500;

const spent = { reads: 0, writes: 0 };
export function count(meta: { rows_read?: number; rows_written?: number } | undefined) {
  spent.reads += meta?.rows_read ?? 0;
  spent.writes += meta?.rows_written ?? 0;
}

/** Adds what this Worker has used since last time to the day's total. */
export async function noteSpent(db: SqlDb, all = false): Promise<void> {
  if (!all && spent.reads < SMALL && spent.writes < SMALL / 10) return;
  const { reads, writes } = spent;
  spent.reads = 0; spent.writes = 0;
  await db.run("INSERT INTO usage_daily (day, metric, amount) VALUES (?1, 'd1_reads', ?2), (?1, 'd1_writes', ?3) ON CONFLICT(day, metric) DO UPDATE SET amount = amount + excluded.amount", [today(), reads, writes]);
}

export async function usedToday(db: SqlDb): Promise<{ reads: number; writes: number }> {
  const rows = await db.all<{ metric: string; amount: number }>("SELECT metric, amount FROM usage_daily WHERE day = ? AND metric IN ('d1_reads','d1_writes')", [today()]);
  const of = (m: string) => rows.find((r) => r.metric === m)?.amount ?? 0;
  return { reads: of("d1_reads"), writes: of("d1_writes") };
}

/** What has run out for today, if anything. */
export const outOf = (used: { reads: number; writes: number }, publishing = false): "reads" | "writes" | null =>
  used.reads >= STOP.reads ? "reads" : used.writes >= (publishing ? STOP.publishing : STOP.writes) ? "writes" : null;

/** Whether the timers may still work today. */
export async function room(db: SqlDb, publishing = false): Promise<boolean> {
  return !outOf(await usedToday(db), publishing);
}
