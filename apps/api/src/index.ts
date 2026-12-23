import { noteCoverage } from "./services/coverage.js";
import { createApp } from "./app.js";
import type { Env } from "./env.js";
import { D1Adapter } from "./lib/db.js";
import { deliverDue } from "./services/hooks.js";
import { collectDue } from "./services/integrations.js";
import { readerTurn } from "./services/reader.js";

const app = createApp();
/** Must match wrangler.toml. */
const HOOKS_CRON = "7,22,37,52 * * * *";
const READER_CRON = "3-58/5 * * * *";

export default {
  fetch: app.fetch,
  /** Separate timers, so they don't share one run's limits: telling other platforms what was published, reading with AI, and collecting. */
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    const db = new D1Adapter(env.CORE_DB);
    ctx.waitUntil(event.cron === HOOKS_CRON ? deliverDue(env, db) : event.cron === READER_CRON ? noteCoverage(env).then((done) => (done ? undefined : readerTurn(env, db))) : collectDue(env, db));
  },
} satisfies ExportedHandler<Env>;
