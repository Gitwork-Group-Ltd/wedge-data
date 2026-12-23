import { createApp } from "./app.js";
import type { Env } from "./env.js";
import { D1Adapter } from "./lib/db.js";
import { deliverDue } from "./services/hooks.js";
import { collectDue } from "./services/integrations.js";

const app = createApp();

export default {
  fetch: app.fetch,
  /** Every 15 minutes: collect from whatever is due, and tell other platforms what was published. */
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    const db = new D1Adapter(env.CORE_DB);
    ctx.waitUntil(Promise.allSettled([collectDue(env, db), deliverDue(env, db)]));
  },
} satisfies ExportedHandler<Env>;
