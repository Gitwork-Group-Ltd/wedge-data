/** Live figures for the "How it fits together" map: what comes in, what it passes through, what goes out. */
import type { Env } from "../env.js";
import { licensedTotals, osmTotals } from "./layered.js";
import { shelves } from "./brain.js";
import { D1Adapter, type SqlDb } from "../lib/db.js";
import { IntegrationsRepo } from "../repo/integrations.js";

export type Tone = "on" | "partly" | "off";

export interface MapInput {
  id: string;
  label: string;
  /** agent: read by the AI agent, then reviewed. review: straight to a person. hub: compared only, never stored. osm: its own database. */
  to: "agent" | "review" | "hub" | "osm" | "licensed" | "notes";
  /** How it arrives (API, RSS, PAGE, SENDS, COMPARE), or for an uploaded list or file, how much came from it. */
  tag: string;
  tone: Tone;
  status: string;
}

/** The shelf a connection fills with notes, if that's what it does. */
const noteShelf = (mapping: string | null) => { const m = mapping ? (JSON.parse(mapping) as { entity: string; system: string }) : null; return m?.entity === "note" ? m.system : null; };

type Row = Awaited<ReturnType<IntegrationsRepo["list"]>>[number];

/** Says what is true now, so nothing looks connected when no data is moving. */
export function integrationStatus(i: Row, hasAgent: boolean): { tone: Tone; status: string } {
  if (i.source_status !== "approved") return { tone: "off", status: "Source needs approval" };
  if (!i.enabled) return { tone: "off", status: "Off" };
  if (i.kind === "push") return i.records > 0 ? { tone: "on", status: "Working" } : { tone: "partly", status: "Ready, nothing received yet" };
  if (i.purpose === "compare") return { tone: "partly", status: "Connected, comparing not built yet" };
  if (i.sync_json) return { tone: "partly", status: "Part way through" };
  if (i.last_run_ok === 0) return { tone: "partly", status: "Last run failed" };
  if (i.waiting > 0 && !hasAgent) return { tone: "partly", status: `${i.waiting} waiting, no agent connected` };
  if (!i.last_run_at) return { tone: "partly", status: "Ready, not run yet" };
  return { tone: "on", status: i.waiting > 0 ? `Working, ${i.waiting} to read` : "Working" };
}

const MAX_FILES = 8;
const num = (n: number) => n.toLocaleString("en-GB");
export function fileStatus(f: { review_status: string; live: number; to_check: number; proposals: number; open: number }): { tag: string; tone: Tone; status: string } {
  const tag = f.live + f.to_check > 0 ? `${num(f.live + f.to_check)} VENUES` : `${num(f.proposals)} SENT`;
  if (f.review_status !== "approved") return { tag, tone: "off", status: "Source needs approval" };
  if (f.to_check > 0) return { tag, tone: "partly", status: `${num(f.to_check)} waiting to be checked` };
  if (f.open > 0) return { tag, tone: "partly", status: `${num(f.open)} waiting for review` };
  return { tag, tone: "on", status: f.live > 0 ? `${num(f.live)} venues live` : "Reviewed" };
}

/** An agent counts as working if its key has been used in the last two days. */
export async function agentState(db: SqlDb) {
  const r = await db.first<{ keys: number; last_seen: string | null; queued: number; reading: number }>(
    `SELECT (SELECT COUNT(*) FROM api_tokens WHERE scope = 'agent' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)) AS keys,
       (SELECT MAX(last_used_at) FROM api_tokens WHERE scope = 'agent' AND revoked_at IS NULL) AS last_seen,
       (SELECT COUNT(*) FROM work_items WHERE state = 'queued') AS queued, (SELECT COUNT(*) FROM work_items WHERE state = 'reading') AS reading`,
    [new Date().toISOString()],
  );
  const s = r!;
  const seen = s.last_seen !== null && Date.now() - Date.parse(s.last_seen) < 2 * 86_400_000;
  const tone: Tone = s.keys === 0 ? "off" : seen ? "on" : "partly";
  return { ...s, tone };
}

export async function dataMap(env: Env) {
  const db = new D1Adapter(env.CORE_DB);
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [integrations, agent, files, counts, osm, lic, hooks, notes] = await Promise.all([
    new IntegrationsRepo(db).list(),
    agentState(db),
    // Anything that arrived without an integration: uploaded lists, files and direct submissions.
    db.all<{ id: string; name: string; review_status: string; live: number; to_check: number; proposals: number; open: number }>(
      `SELECT s.id, s.name, s.review_status,
        COALESCE((SELECT SUM(published + linked) FROM import_batches b WHERE b.source_id = s.id), 0) AS live,
        COALESCE((SELECT SUM(MAX(0, venues - published - linked - changed - held)) FROM import_batches b WHERE b.source_id = s.id AND b.state IN ('needs_review','publishing')), 0) AS to_check,
        COUNT(DISTINCT c.proposal_id) AS proposals, COUNT(DISTINCT CASE WHEN p.state = 'needs_review' THEN p.id END) AS open
       FROM sources s JOIN source_records r ON r.source_id = s.id AND r.integration_id IS NULL
       LEFT JOIN claims c ON c.source_record_id = r.id LEFT JOIN proposals p ON p.id = c.proposal_id
       GROUP BY s.id ORDER BY live + to_check DESC, proposals DESC, s.name`,
    ),
    db.first<Record<"lists" | "records30" | "open" | "pending" | "venues" | "courses" | "equipment" | "keys" | "note_keys", number>>(
      `SELECT
        (SELECT COUNT(*) FROM import_batches WHERE state IN ('needs_review','publishing')) AS lists,
        (SELECT COUNT(*) FROM source_records WHERE created_at >= ?) AS records30,
        (SELECT COUNT(*) FROM proposals WHERE state = 'needs_review') AS open,
        (SELECT COUNT(*) FROM claims WHERE status = 'pending') AS pending,
        (SELECT COALESCE(SUM(n), 0) FROM venue_counts WHERE status = 'published') AS venues,
        (SELECT COUNT(*) FROM courses WHERE status = 'published') AS courses,
        (SELECT COUNT(*) FROM equipment_models WHERE status = 'published') AS equipment,
        (SELECT COUNT(*) FROM api_tokens WHERE scope = 'read_api' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)) AS keys,
        (SELECT COUNT(*) FROM api_tokens WHERE scope = 'read_api' AND notes = 1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)) AS note_keys`,
      [since, new Date().toISOString(), new Date().toISOString()],
    ),
    osmTotals(env),
    licensedTotals(env),
    db.all<{ name: string; enabled: number; last_ok: number | null; sent: number }>("SELECT name, enabled, last_ok, sent FROM hooks ORDER BY created_at"),
    env.BRAIN_DB ? shelves(new D1Adapter(env.BRAIN_DB)) : [],
  ]);
  const c = counts!;
  const inputs: MapInput[] = integrations.map((i) => ({
    id: i.id, label: i.name, ...integrationStatus(i, agent.keys > 0 || !!env.AI),
    to: i.source_kind === "osm" ? "osm" : i.purpose === "compare" ? "hub" : noteShelf(i.mapping_json) ? "notes" : i.kind === "push" || i.mapping_json ? "review" : "agent",
    tag: i.kind === "push" ? "SENDS" : i.purpose === "compare" ? "COMPARE" : (i.kind.toUpperCase() as "API" | "RSS" | "PAGE"),
  }));
  for (const f of files.slice(0, MAX_FILES)) inputs.push({ id: f.id, label: f.name, to: "review", ...fileStatus(f) });
  if (files.length > MAX_FILES) inputs.push({ id: "more", label: "More sources", to: "review", tag: String(files.length - MAX_FILES), tone: "on", status: `${files.length - MAX_FILES} more on the Sources page` });

  if (lic.clubs) inputs.push({ id: "provider", label: "golfapi.io", to: "licensed", tag: `${lic.clubs.toLocaleString("en-GB")} CLUBS`, tone: "on", status: `${(lic.cards ?? 0).toLocaleString("en-GB")} scorecards held` });
  if (osm.courses) inputs.push({ id: "osm-planet", label: "OpenStreetMap", to: "osm", tag: `${osm.courses.toLocaleString("en-GB")} MAPS`, tone: "on", status: `${(osm.holes ?? 0).toLocaleString("en-GB")} holes mapped` });

  // A shelf the hub fills itself is already shown as a connection.
  const fed = new Set(integrations.map((i) => noteShelf(i.mapping_json)));
  for (const x of notes) if (!fed.has(x.id)) inputs.push({ id: `notes-${x.id}`, label: x.name, to: "notes", tag: `${num(x.notes)} NOTES`, tone: "on", status: `Last updated ${x.synced_at.slice(0, 10)}` });

  const live = hooks.filter((h) => h.enabled);
  const told: Tone = !live.length ? "off" : live.every((h) => h.last_ok === 1) ? "on" : "partly";
  const published = c.venues + c.courses + c.equipment > 0;
  const api: Tone = c.keys === 0 ? "off" : published ? "on" : "partly";
  return {
    checked_at: new Date().toISOString(),
    inputs,
    agent,
    review: { proposals: c.open, values: c.pending, lists: c.lists },
    hub: { venues: c.venues, courses: c.courses, equipment: c.equipment },
    osm: { courses: osm.courses ?? 0, linked: osm.linked ?? 0, holes: osm.holes ?? 0, greens: osm.greens ?? 0 },
    licensed: { clubs: lic.clubs ?? 0, linked: lic.linked ?? 0, maybe: lic.maybe ?? 0, courses: lic.courses ?? 0, cards: lic.cards ?? 0, greens: lic.greens ?? 0, problems: lic.problems ?? 0 },
    outputs: [
      { id: "api", label: "Data API", tone: api },
      { id: "changes", label: "Changes feed", tone: api },
      { id: "export", label: "Bulk export", tone: api },
      { id: "assistants", label: "AI assistants", tone: api },
      { id: "hooks", label: "Notifications", tone: told },
      { id: "osm", label: "OSM API", tone: (env.OSM_API_ENABLED === "true" ? "on" : "off") as Tone },
    ],
    notes: { count: notes.reduce((t, x) => t + x.notes, 0), tone: (c.note_keys === 0 ? "off" : notes.length ? "on" : "partly") as Tone },
    keys: c.keys,
    records_30_days: c.records30,
  };
}
