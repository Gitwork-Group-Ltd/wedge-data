import type { Context } from "hono";

export class HttpError extends Error {
  constructor(
    public readonly status: 400 | 401 | 403 | 404 | 409 | 422 | 429 | 500 | 503,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (code: string, msg: string, details?: unknown) => new HttpError(400, code, msg, details);
export const unauthorised = (msg = "Sign-in required") => new HttpError(401, "unauthorised", msg);
export const forbidden = (msg = "Not allowed") => new HttpError(403, "forbidden", msg);
export const notFound = (msg = "Not found") => new HttpError(404, "not_found", msg);
export const conflict = (code: string, msg: string, details?: unknown) => new HttpError(409, code, msg, details);
export const unprocessable = (code: string, msg: string, details?: unknown) => new HttpError(422, code, msg, details);

export function errorResponse(c: Context, err: unknown) {
  if (err instanceof HttpError) {
    return c.json({ error: { code: err.code, message: err.message, details: err.details ?? null } }, err.status);
  }
  // The free plan's daily allowance. Everything fails until midnight UTC, so say so rather than look broken.
  if (err instanceof Error && /daily row (read|write) limit/i.test(err.message)) {
    c.header("Retry-After", String(Math.ceil((Date.parse(`${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`) - Date.now()) / 1000)));
    return c.json({ error: { code: "daily_limit", message: "The hub has used up today's free database allowance. It comes back at midnight UTC, and nothing has been lost." } }, 503);
  }
  // Never echo internal error text to clients; it may contain data or SQL.
  console.error("unhandled", err instanceof Error ? err.message : String(err));
  return c.json({ error: { code: "internal", message: "Something went wrong" } }, 500);
}
