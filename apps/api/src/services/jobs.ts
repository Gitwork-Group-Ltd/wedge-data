/** The hub's own timers: what each one is for, when it runs, how it's doing, and what went wrong. */
import type { Env } from "../env.js";
import { D1Adapter, type SqlDb } from "../lib/db.js";
import { idAt, nowIso, uuidv7 } from "../lib/ids.js";
import { reason, takeProblems, type JobId } from "../lib/problems.js";
import { LIMIT, outOf, STOP, usedToday } from "../lib/tally.js";
import { aiLimit, aiUsed } from "./ai.js";
import { autopilot, venuesADay } from "./autopilot.js";

/** Must match wrangler.toml. */
export const CRON = { collect: "*/15 * * * *", publish: "7,22,37,52 * * * *", read: "* * * * *", pages: "1-59/3 * * * *" } as const;
export const MINUTES: Record<string, number[]> = { [CRON.collect]: [0, 15, 30, 45], [CRON.publish]: [7, 22, 37, 52], [CRON.read]: Array.from({ length: 60 }, (_, i) => i), [CRON.pages]: Array.from({ length: 20 }, (_, i) => i * 3 + 1) };

interface Job { name: string; what: string; cron: string; every: number; often: string; /** Runs even when the day's allowance is nearly used. */ always?: true }
export const JOBS = {
  autopilot: { name: "Autopilot", what: "Publishes new venues, and anything in Review that passed every check", cron: CRON.publish, every: 15, often: "Every 15 minutes, or every minute while new courses are waiting" },
  reader: { name: "AI reader and sorter", what: "Reads club websites, says what each venue is, matches requests and sums up notes", cron: CRON.read, every: 1, often: "Every minute, once the day's new courses are in" },
  pages: { name: "Page reader", what: "Reads the next page on the list, while the AI reader is busy sorting", cron: CRON.pages, every: 3, often: "Every 3 minutes, once the day's new courses are in" },
  collect: { name: "Connections", what: "Visits each connected website, feed or API that's due", cron: CRON.collect, every: 15, often: "Every 15 minutes" },
  photos: { name: "Photo finder", what: "Looks for free photos of each venue on Wikimedia Commons", cron: CRON.collect, every: 15, often: "Every 15 minutes" },
  hooks: { name: "Updates to other platforms", what: "Tells connected platforms what was published", cron: CRON.publish, every: 15, often: "Every 15 minutes", always: true },
  coverage: { name: "Daily scores", what: "Works out how complete our data is, and how it compares with golfapi.io", cron: CRON.read, every: 1440, often: "Once a day, after midnight UTC" },
} as const satisfies Record<JobId, Job>;

/** What a job says when it finishes. Null when there was nothing to do. */
export type Did = string | null;
const KEEP_DAYS = 30;

/** Runs each job side by side and keeps a note of how it went. One failing mustn't stop the one beside it. */
export async function runJobs(db: SqlDb, jobs: Partial<Record<JobId, () => Promise<Did>>>): Promise<void> {
  const done = await Promise.all(Object.entries(jobs).map(async ([id, go]) => {
    const job = id as JobId, start = Date.now();
    try { return { job, ok: 1, did: await go(), error: null, ms: Date.now() - start }; } catch (e) {
      console.error("timer job failed", job, reason(e));
      return { job, ok: 0, did: null, error: reason(e), ms: Date.now() - start };
    }
  }));
  // Reading and the daily scores share a timer, and only one of them runs at a time.
  const ran = done.filter((d) => d.job !== "coverage" || d.did || d.error);
  const at = nowIso(), day = at.slice(0, 10), g = (k: string) => `json_extract(value,'$.${k}')`;
  const wrong = [...ran.flatMap((d) => (d.error ? [{ id: uuidv7(), job: d.job, at, message: d.error, stopped: 1 }] : [])), ...takeProblems().map((p) => ({ id: uuidv7(), ...p, stopped: 0 }))];
  if (ran.length) await db.run(
    `INSERT INTO job_days (day, job, runs, busy, failed, ms, last_at, last_ok, did, did_at)
     SELECT ?1, ${g("job")}, 1, ${g("did")} IS NOT NULL, 1 - ${g("ok")}, ${g("ms")}, ?2, ${g("ok")}, ${g("did")}, CASE WHEN ${g("did")} IS NOT NULL THEN ?2 END FROM json_each(?3) WHERE 1
     ON CONFLICT(day, job) DO UPDATE SET runs = runs + 1, busy = busy + excluded.busy, failed = failed + excluded.failed, ms = ms + excluded.ms, last_at = excluded.last_at, last_ok = excluded.last_ok, did = COALESCE(excluded.did, did), did_at = COALESCE(excluded.did_at, did_at)`,
    [day, at, JSON.stringify(ran)]);
  if (wrong.length) await db.batch([
    { sql: `INSERT INTO job_errors (id, job, at, message, stopped) SELECT ${["id", "job", "at", "message", "stopped"].map(g).join(", ")} FROM json_each(?)`, params: [JSON.stringify(wrong)] },
    // An id starts with when it was made, so the old ones are at the front.
    { sql: "DELETE FROM job_errors WHERE id < ?", params: [idAt(Date.now() - KEEP_DAYS * 86_400_000)] },
  ]);
}

/** The next time a timer goes off. */
export function nextRun(minutes: number[], from: Date): string {
  const t = new Date(from); t.setUTCSeconds(0, 0);
  do t.setUTCMinutes(t.getUTCMinutes() + 1); while (!minutes.includes(t.getUTCMinutes()));
  return t.toISOString();
}

interface DayRow { day: string; job: JobId; runs: number; busy: number; failed: number; ms: number; last_at: string; last_ok: number; did: string | null; did_at: string | null }
export type State = "ok" | "failed" | "late" | "paused" | "off" | "new";

export async function jobsNow(env: Env, now = new Date()) {
  const db = new D1Adapter(env.CORE_DB);
  const today = now.toISOString().slice(0, 10), back = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString().slice(0, 10);
  const [rows, errors, sites, waiting, used, ai, pilot, connected] = await Promise.all([
    db.all<DayRow>("SELECT * FROM job_days WHERE day >= ? ORDER BY day DESC", [back(6)]),
    db.all<{ id: string; job: string; at: string; message: string; stopped: number }>("SELECT * FROM job_errors ORDER BY id DESC LIMIT 25"),
    db.all<{ detail: string | null; n: number }>("SELECT detail, COUNT(*) AS n FROM work_items WHERE state = 'failed' GROUP BY detail ORDER BY n DESC LIMIT 8"),
    db.first<{ venues: number; lists: number; pages: number }>(
      `SELECT (SELECT COALESCE(SUM(venues - published - linked - held), 0) FROM import_batches WHERE state IN ('needs_review','publishing')) AS venues,
         (SELECT COUNT(*) FROM import_batches WHERE state IN ('needs_review','publishing')) AS lists, (SELECT COUNT(*) FROM work_items WHERE state = 'queued') AS pages`),
    usedToday(db), aiUsed(db), autopilot(db),
    db.first<{ n: number }>("SELECT COUNT(*) AS n FROM integrations WHERE enabled = 1"),
  ]);
  const midnight = new Date(`${today}T00:00:00Z`); midnight.setUTCDate(midnight.getUTCDate() + 1);
  const full = outOf(used);
  const off: Partial<Record<JobId, string>> = { ...(pilot.on ? {} : { autopilot: "Autopilot is switched off" }), ...(connected!.n ? {} : { collect: "Nothing is connected yet" }) };
  const jobs = (Object.keys(JOBS) as JobId[]).map((id) => {
    const j: Job = JOBS[id], mine = rows.filter((r) => r.job === id), last = mine[0], t = last?.day === today ? last : undefined, did = mine.find((r) => r.did);
    const paused = !j.always && !!outOf(used, id === "autopilot"), daily = j.every === 1440;
    // Timers can be a minute or two behind, so it has to miss a few before it counts as late.
    const late = last && now.getTime() - Date.parse(last.last_at) > (daily ? 1500 : j.every * 3 + 5) * 60_000;
    // The first run after a pause still looks old until it's had its turn.
    const fresh = now.getTime() - Date.parse(`${today}T00:00:00Z`) < (j.every * 3 + 5) * 60_000;
    const state: State = off[id] ? "off" : paused && !(daily && t) ? "paused" : !last ? "new" : !last.last_ok ? "failed" : late && !fresh ? "late" : "ok";
    return {
      id, name: j.name, what: j.what, often: j.often, state, why: off[id] ?? (state === "paused" && !full ? "Done publishing for today. Starts again after midnight UTC" : null), last_at: last?.last_at ?? null,
      next_at: off[id] ? null : (paused || (daily && t)) ? nextRun(MINUTES[j.cron]!, new Date(midnight.getTime() - 60_000)) : nextRun(MINUTES[j.cron]!, now),
      today: { runs: t?.runs ?? 0, busy: t?.busy ?? 0, failed: t?.failed ?? 0, seconds: t?.runs ? Math.round(t.ms / t.runs / 100) / 10 : null }, did: did?.did ?? null, did_at: did?.did_at ?? null,
    };
  });
  const a_day = venuesADay(env);
  return {
    jobs, errors: errors.map((e) => ({ ...e, job: JOBS[e.job as JobId]?.name ?? e.job, stopped: !!e.stopped })), sites: sites.map((s) => ({ why: s.detail ?? "No reason given", n: s.n })),
    paused: full && { by: full, until: midnight.toISOString() },
    waiting: { ...waiting!, a_day, days: a_day && waiting!.venues ? Math.ceil(waiting!.venues / a_day) : 0 },
    allowance: { ai: { used: ai, limit: aiLimit(env), connected: !!env.AI }, reads: { used: used.reads, limit: LIMIT.reads, stop: STOP.reads }, writes: { used: used.writes, limit: LIMIT.writes, stop: STOP.writes, publishing: STOP.publishing } },
  };
}
