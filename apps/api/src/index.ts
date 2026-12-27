import { noteCoverage } from "./services/coverage.js";
import { createApp } from "./app.js";
import type { Env } from "./env.js";
import { D1Adapter } from "./lib/db.js";
import { noteSpent, room } from "./lib/tally.js";
import { autopilotTurn, publishParts, venuesWaiting } from "./services/autopilot.js";
import { refreshRecalls } from "./services/places.js";
import { findPhotos } from "./services/photos.js";
import { deliverDue } from "./services/hooks.js";
import { collectDue } from "./services/integrations.js";
import { CRON, MINUTES, runJobs } from "./services/jobs.js";
import { pagesTurn, readerTurn } from "./services/reader.js";

const app = createApp();
const PUBLISHING = MINUTES[CRON.publish]!;

export default {
  fetch: app.fetch,
  /** Separate timers, so they don't share one run's limits: telling other platforms what was published, reading with AI, and collecting. */
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    const db = new D1Adapter(env.CORE_DB);
    const minute = new Date(event.scheduledTime).getUTCMinutes(), sortFirst = minute % 3 === 0;
    const work = async () => {
      // Others are always told what was published. The rest waits for tomorrow once the day's share is used.
      const go = await room(db, event.cron === CRON.publish);
      // New venues come first: one part a minute until they're in, or publishing has had its share. Reading, which also costs writes, waits for that.
      const loading = go && (event.cron === CRON.read || event.cron === CRON.pages) && (await room(db, true)) && (await venuesWaiting(env, db));
      if (event.cron === CRON.publish) await runJobs(db, { hooks: () => deliverDue(env, db), ...(go && { autopilot: () => autopilotTurn(env, db) }) });
      else if (go && event.cron === CRON.collect) await runJobs(db, { collect: async () => (await collectDue(env, db)) ?? refreshRecalls(db), photos: async () => { const n = await findPhotos(db); return n ? `Found ${n} ${n === 1 ? "photo" : "photos"}` : null; } });
      else if (go && event.cron === CRON.pages) { if (!loading) await runJobs(db, { pages: () => pagesTurn(env, db, minute % 2 === 0) }); }
      else if (go) {
        let scored = false;
        await runJobs(db, { coverage: async () => ((scored = await noteCoverage(env)) ? "Worked out today's scores" : null) });
        // The publishing timer goes off in these minutes too, and would pick the same part.
        if (loading && !scored && !PUBLISHING.includes(minute)) await runJobs(db, { autopilot: () => publishParts(env, db, 1) });
        else if (!scored) await runJobs(db, { reader: () => readerTurn(env, db, sortFirst, minute % 5 < 3) });
      }
      // A timer with nothing to do doesn't spend a write saying so.
      await noteSpent(db, go);
    };
    ctx.waitUntil(work());
  },
} satisfies ExportedHandler<Env>;
