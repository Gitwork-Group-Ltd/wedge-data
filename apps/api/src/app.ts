import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { AppBindings } from "./env.js";
import { D1Adapter } from "./lib/db.js";
import { errorResponse, notFound } from "./lib/errors.js";
import { noteSpent } from "./lib/tally.js";
import { admin } from "./routes/admin.js";
import { agent, mcp } from "./routes/agent.js";
import { foundry } from "./routes/foundry.js";
import { intake } from "./routes/intake.js";
import { pipeline } from "./routes/pipeline.js";
import { signin } from "./routes/signin.js";
import { v1 } from "./routes/v1.js";

export function createApp() {
  const app = new Hono<AppBindings>();
  app.use("*", secureHeaders());
  app.use("*", async (c, next) => {
    await next();
    const noted = noteSpent(new D1Adapter(c.env.CORE_DB)).catch(() => undefined);
    try { c.executionCtx.waitUntil(noted); } catch { await noted; }
  });
  app.get("/health", (c) => c.json({ ok: true }));
  app.route("/", signin);
  app.route("/admin/api", admin);
  app.route("/pipeline", pipeline);
  app.route("/agent", agent);
  app.route("/mcp", mcp);
  app.route("/v1", v1);
  app.route("/intake", intake);
  app.route("/foundry/api/v1", foundry);
  app.notFound((c) => errorResponse(c, notFound()));
  app.onError((err, c) => errorResponse(c, err));
  return app;
}
