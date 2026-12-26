import { noteCoverage } from "./services/coverage.js";
import { createApp } from "./app.js";
import type { Env } from "./env.js";
import { D1Adapter } from "./lib/db.js";
import { noteSpent, room } from "./lib/tally.js";
import { autopilotTurn } from "./services/autopilot.js";
import { findPhotos } from "./services/photos.js";
import { deliverDue } from "./services/hooks.js";
import { collectDue } from "./services/integrations.js";
import { readerTurn } from "./services/reader.js";

const app = createApp();
/** Must match wrangler.toml. */
const HOOKS_CRON = "7,22,37,52 * * * *";
const READER_CRON = "1-59/2 * * * *";

/** One job failing mustn't stop the one beside it, but it still has to be seen. */
const report = (done: PromiseSettledResult<unknown>[]) => { for (const d of done) if (d.status === "rejected") console.error("timer job failed", d.reason instanceof Error ? d.reason.message : "unknown"); };

export default {
  fetch: app.fetch,
  /** Separate timers, so they don't share one run's limits: telling other platforms what was published, reading with AI, and collecting. */
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    const db = new D1Adapter(env.CORE_DB);
    const sortFirst = Math.floor(new Date(event.scheduledTime).getUTCMinutes() / 2) % 3 === 0;
    const work = async () => {
      // Others are always told what was published. The rest waits for tomorrow once the day's share is used.
      const go = await room(db);
      const jobs = event.cron === HOOKS_CRON ? [deliverDue(env, db), ...(go ? [autopilotTurn(env, db)] : [])]
        : !go ? [] : event.cron === READER_CRON ? [noteCoverage(env).then((done) => (done ? undefined : readerTurn(env, db, sortFirst)))] : [collectDue(env, db), findPhotos(db)];
      report(await Promise.allSettled(jobs));
      await noteSpent(db, true);
    };
    ctx.waitUntil(work());
  },
} satisfies ExportedHandler<Env>;
