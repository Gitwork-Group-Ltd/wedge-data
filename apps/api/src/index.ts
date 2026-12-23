import { createApp } from "./app.js";
import type { Env } from "./env.js";

const app = createApp();

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, _env: Env, _ctx: ExecutionContext) {
    // Phase 2: dispatcher that enqueues small jobs and stops at 80% of daily limits.
  },
} satisfies ExportedHandler<Env>;
