import type { Context } from "hono";
import { badRequest } from "./errors.js";

/** Parses a JSON object body with a size cap. Bodies are untrusted input. */
export async function jsonBody(c: Context, maxBytes = 512_000): Promise<Record<string, unknown>> {
  const text = await c.req.text();
  if (text.length > maxBytes) throw badRequest("body_too_large", `Body over ${maxBytes} bytes`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw badRequest("invalid_json", "Body is not valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw badRequest("invalid_body", "Body must be a JSON object");
  return parsed as Record<string, unknown>;
}

export function str(o: Record<string, unknown>, key: string, opts: { required?: boolean; max?: number } = {}): string | null {
  const v = o[key];
  if (v === undefined || v === null || v === "") {
    if (opts.required) throw badRequest("missing_field", `${key} is required`);
    return null;
  }
  if (typeof v !== "string") throw badRequest("invalid_field", `${key} must be a string`);
  if (v.length > (opts.max ?? 2000)) throw badRequest("invalid_field", `${key} is too long`);
  return v;
}

export function bool01(o: Record<string, unknown>, key: string): 0 | 1 {
  const v = o[key];
  if (typeof v !== "boolean") throw badRequest("invalid_field", `${key} must be true or false`);
  return v ? 1 : 0;
}

export function isoDate(o: Record<string, unknown>, key: string, required = true): string | null {
  const v = str(o, key, { required, max: 40 });
  if (v === null) return null;
  if (Number.isNaN(Date.parse(v))) throw badRequest("invalid_field", `${key} must be an ISO date`);
  return v;
}
