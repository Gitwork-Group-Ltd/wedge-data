import { createApp } from "./app.js";
import type { Env } from "./env.js";
import { D1Adapter } from "./lib/db.js";
import { collectDue } from "./services/integrations.js";

const app = createApp();

export default {
  fetch: app.fetch,
  /** Every 15 minutes: collect from whichever feeds, pages and APIs are due. */
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(collectDue(env, new D1Adapter(env.CORE_DB)));
  },
} satisfies ExportedHandler<Env>;
