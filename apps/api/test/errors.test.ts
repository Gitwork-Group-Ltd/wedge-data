import { Hono } from "hono";
import { expect, it } from "vitest";
import { errorResponse } from "../src/lib/errors.js";

it("says when the day's database allowance is used up, and never shows any other inside error", async () => {
  const ask = async (message: string) => { const app = new Hono(); app.get("/", () => { throw new Error(message); }); app.onError((e, c) => errorResponse(c, e)); return app.request("/"); };
  const r = await ask("D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan");
  expect(r.status).toBe(503);
  expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(((await r.json()) as { error: { code: string } }).error.code).toBe("daily_limit");
  const other = await ask("no such table: secrets");
  expect(other.status).toBe(500);
  expect(await other.text()).not.toContain("secrets");
});
