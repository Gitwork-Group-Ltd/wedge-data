/** Every club's own website, taken from the venues we hold, a few at a time and the ones the AI can't place first, then the most wanted. */
import type { SqlDb } from "../lib/db.js";
import { nowIso, uuidv7 } from "../lib/ids.js";
import { rest, resting } from "../lib/rest.js";
import { IntegrationsRepo, type IntegrationRow } from "../repo/integrations.js";
import { checkUrl } from "./fetcher.js";

/** Stands in for an address on a connection that covers many sites. ".invalid" can never be a real one. */
export const ROSTER_URL = "https://club-websites.invalid/";
/** Not a club's own site: social pages, booking systems and directories have their own terms. */
const NOT_OWN = /(^|\.)(facebook|instagram|twitter|x|linkedin|youtube|tiktok|google|goo|forms|linktr|bit|eventbrite|tripadvisor|booking|wikipedia|golfshake|golfnow|teeofftimes|brsgolf|yourgolfbooking|club-noticeboard|golfgenius|clubv1|intelligentgolf|mytimeactive|picniq|leadingcourses|1golf|golfpass)\.[a-z.]{2,6}$/;

const hostOf = (u: string) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };

/** The address to read, or null when it isn't the club's own site. Old http addresses are tried as https. */
export function ownSite(raw: string): string | null {
  const host = hostOf(raw);
  if (!host || NOT_OWN.test(host)) return null;
  try { return checkUrl(raw.trim().replace(/^http:/i, "https:")); } catch { return null; }
}

const SITES = `SELECT v.id, v.name, v.website, v.is_fixture FROM venues v WHERE v.status = 'published' AND v.website IS NOT NULL`;

export async function siteSample(db: SqlDb) {
  const all = await db.all<{ website: string }>(`${SITES} ORDER BY v.id LIMIT 200`);
  const n = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM venues WHERE status = 'published' AND website IS NOT NULL");
  return { total: n!.n, url: all.map((v) => ownSite(v.website)).find(Boolean) ?? null };
}

/** Adds the next few clubs to the reading list. Returns how many. Does nothing while enough first pages still wait. */
export async function queueClubSites(db: SqlDb, only: IntegrationRow | null = null, take = 60): Promise<number> {
  const i = only ?? (await db.first<IntegrationRow>("SELECT i.* FROM integrations i JOIN sources s ON s.id = i.source_id WHERE i.roster = 1 AND i.enabled = 1 AND s.review_status = 'approved' AND s.can_use_with_ai = 1 ORDER BY i.last_run_at LIMIT 1"));
  // Finding out that none are due means reading every venue, so once is enough for an hour.
  if (!i || (!only && (await resting(db, "sites", 60)))) return 0;
  const waiting = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM work_items WHERE integration_id = ? AND state = 'queued' AND parent_id IS NULL", [i.id]);
  if (waiting!.n >= Math.min(take, 20)) return 0;
  const now = nowIso();
  const fixture = (await db.first<{ kind: string }>("SELECT kind FROM sources WHERE id = ?", [i.source_id]))!.kind === "fixture" ? 1 : 0;
  // Never read, or not since the interval. A venue is found by its id, so a changed address is read again.
  const next = await db.all<{ id: string; name: string; website: string; shared: number }>(
    `WITH seen AS (SELECT venue_id, MAX(updated_at) AS at FROM work_items WHERE integration_id = ?1 AND parent_id IS NULL AND venue_id IS NOT NULL GROUP BY venue_id),
       wanted AS (SELECT venue_id, SUM(demand_count) AS n FROM course_requests WHERE found = 'held' GROUP BY venue_id)
     SELECT v.id, v.name, v.website, (SELECT COUNT(*) FROM venues o WHERE o.website = v.website) AS shared
     FROM (${SITES} AND v.is_fixture = ?2) v LEFT JOIN seen ON seen.venue_id = v.id LEFT JOIN wanted w ON w.venue_id = v.id
     WHERE seen.at IS NULL OR unixepoch(seen.at) <= unixepoch('now') - ?3 * 3600
     ORDER BY seen.at IS NOT NULL, EXISTS (SELECT 1 FROM venue_sorts t WHERE t.venue_id = v.id AND t.kind = 'unsure') DESC, COALESCE(w.n, 0) DESC, seen.at, v.id LIMIT ?4`, [i.id, fixture, i.every_hours, take],
  );
  if (!next.length) await rest(db, "sites");
  const urls = JSON.stringify(next.map((v) => ownSite(v.website)));
  const held = await db.all<{ url: string; venue_id: string | null }>("SELECT url, venue_id FROM work_items WHERE integration_id = ? AND url IN (SELECT value FROM json_each(?))", [i.id, urls]);
  const taken = new Set(held.filter((h) => !next.some((v) => v.id === h.venue_id && ownSite(v.website) === h.url)).map((h) => h.url));
  // One that can't be read is still noted, so the list moves on.
  const rows = next.map((v) => {
    // One address used by several venues belongs to an operator, and doesn't say which venue it means.
    const own = v.shared > 1 ? null : ownSite(v.website);
    const url = own && !taken.has(own) ? own : null;
    if (url) taken.add(url);
    return { id: uuidv7(), venue: v.id, url: url ?? `${ROSTER_URL}${v.id}`, title: v.name, state: url ? "queued" : "nothing", detail: url ? null : "Not a website of the club's own, so it was left alone" };
  });
  await db.run(
    `INSERT INTO work_items (id, integration_id, url, title, state, detail, venue_id, created_at, updated_at)
     SELECT json_extract(value,'$.id'), ?1, json_extract(value,'$.url'), json_extract(value,'$.title'), json_extract(value,'$.state'), json_extract(value,'$.detail'), json_extract(value,'$.venue'), ?2, ?2 FROM json_each(?3) WHERE true
     ON CONFLICT(integration_id, url) DO UPDATE SET state = excluded.state, detail = excluded.detail, venue_id = excluded.venue_id, attempts = 0, updated_at = excluded.updated_at WHERE work_items.state NOT IN ('queued','reading')`,
    [i.id, now, JSON.stringify(rows)],
  );
  const queued = rows.filter((r) => r.state === "queued").length;
  await new IntegrationsRepo(db).recordRun(i.id, true, next.length ? `${queued} more club ${queued === 1 ? "website" : "websites"} to read` : "Every club website has been read");
  return next.length;
}
