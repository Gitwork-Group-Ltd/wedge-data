/** UUIDv7: time-ordered, so ids sort by creation and merge cleanly into other systems. */
export function uuidv7(now = Date.now()): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let ts = now;
  for (let i = 5; i >= 0; i--) {
    bytes[i] = ts & 0xff;
    ts = Math.floor(ts / 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Comes before every id made on or after a day. */
export const idAt = (ms: number): string => { const h = ms.toString(16).padStart(12, "0"); return `${h.slice(0, 8)}-${h.slice(8)}`; };
export const firstIdOf = (day: string): string => idAt(Date.parse(`${day}T00:00:00Z`));

export function nowIso(): string {
  return new Date().toISOString();
}

export async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Random token with a recognisable prefix so leaked tokens are easy to find in scanners. */
export function newToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const b64 = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `ghub_${b64}`;
}

/** Stable JSON (sorted keys) so equal snapshots hash equally. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`).join(",")}}`;
}

/** A list as JSON texts of about a megabyte each. D1 refuses any single value over two. */
export function chunkJson(items: unknown[], limit = 1_000_000): string[] {
  const out: string[] = [];
  const size = new TextEncoder();
  let part: string[] = [], n = 0;
  for (const x of items) {
    const t = JSON.stringify(x), b = size.encode(t).length;
    if (part.length && n + b > limit) { out.push(`[${part.join(",")}]`); part = []; n = 0; }
    part.push(t); n += b + 1;
  }
  if (part.length) out.push(`[${part.join(",")}]`);
  return out;
}
