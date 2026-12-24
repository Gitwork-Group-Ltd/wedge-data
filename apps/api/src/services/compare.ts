/** Compares what a source says about a venue with what's live, and decides what it may change. */
import type { MappedRow, VenueSnapshot } from "@hub/schema";
import { nameScore } from "@hub/matching";
import type { SqlDb } from "../lib/db.js";

const digits = (v: string) => v.replace(/\D/g, "").replace(/^0+/, "");
/** The same number with and without its country code. */
const samePhone = (a: string, b: string) => { const [s, l] = [digits(a), digits(b)].sort((x, y) => x.length - y.length) as [string, string]; return s === l || (s.length >= 7 && l.endsWith(s) && l.length - s.length <= 3); };
const host = (v: string) => { try { return new URL(v).hostname.replace(/^www\./, ""); } catch { return v; } };
/** Whether two sources are saying the same thing in different words. */
export function sameValue(field: string, a: string | number, b: string | number): boolean {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number") return (field === "latitude" || field === "longitude") && Math.abs(a - b) < 0.003;
  const [x, y] = [String(a), String(b)];
  if (field === "phone") return samePhone(x, y);
  if (field === "website") return host(x) === host(y);
  if (field === "name") return nameScore(x, y) >= 0.85;
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return plain(x) === plain(y) || (field === "address" && (plain(x).includes(plain(y)) || plain(y).includes(plain(x))));
}

export interface Difference { set: Record<string, string | number>; clash: { field: string; ours: string | number; from: string; theirs: string | number }[] }
/**
 * What a source may change on a venue we already have: fill a gap, or correct its own earlier value.
 * It never overwrites another source. Those are listed for a person.
 */
export function compare(now: VenueSnapshot, values: MappedRow["values"], sourceId: string): Difference {
  const out: Difference = { set: {}, clash: [] };
  for (const [field, theirs] of Object.entries(values)) {
    const ours = now.fields[field];
    if (!ours) out.set[field] = theirs;
    else if (ours.source_id === sourceId) { if (ours.value !== theirs) out.set[field] = theirs; }
    else if (!sameValue(field, ours.value as string | number, theirs)) out.clash.push({ field, ours: ours.value as string | number, from: ours.source_name, theirs });
  }
  // Half of one source's location and half of another's is worse than none.
  for (const [a, b] of [["latitude", "longitude"], ["longitude", "latitude"]] as const) if (a in out.set && !(b in out.set) && now.fields[b]?.source_id !== sourceId) delete out.set[a];
  return out;
}

export interface Live { venue: string; version: number; snapshot: VenueSnapshot }

/** The live version of these venues, by our own id. */
export async function liveById(db: SqlDb, ids: string[]): Promise<Map<string, Live>> {
  if (!ids.length) return new Map();
  const found = await db.all<{ venue: string; version: number; snapshot_json: string }>(
    `SELECT h.root_id AS venue, p.version, p.snapshot_json FROM published_heads h JOIN publications p ON p.id = h.publication_id
     WHERE h.root_type = 'venue' AND h.root_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  );
  return new Map(found.map((f) => [f.venue, { venue: f.venue, version: f.version, snapshot: JSON.parse(f.snapshot_json) as VenueSnapshot }]));
}

/** The live version of each venue these rows are already linked to, by their id. */
export async function liveFor(db: SqlDb, rows: MappedRow[]): Promise<Map<string, Live>> {
  if (!rows.length) return new Map();
  const found = await db.all<{ k: string; venue: string; version: number; snapshot_json: string }>(
    // Starts from the rows sent, so the work doesn't grow with the size of the hub.
    `SELECT e.system || ':' || e.value AS k, e.entity_id AS venue, p.version, p.snapshot_json
     FROM json_each(?) j CROSS JOIN external_ids e INDEXED BY external_ids_active ON e.system = json_extract(j.value,'$.system') AND e.value = json_extract(j.value,'$.value') AND e.status = 'linked'
     JOIN published_heads h ON h.root_type = 'venue' AND h.root_id = e.entity_id JOIN publications p ON p.id = h.publication_id
     WHERE e.entity_type = 'venue'`,
    [JSON.stringify(rows.map((r) => r.id))],
  );
  return new Map(found.map((f) => [f.k, { venue: f.venue, version: f.version, snapshot: JSON.parse(f.snapshot_json) as VenueSnapshot }]));
}
