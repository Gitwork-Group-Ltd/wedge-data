/** Live figures for the "How it fits together" map: what comes in, what it passes through, what goes out. */
import type { Env } from "../env.js";
import { D1Adapter, type SqlDb } from "../lib/db.js";
import { IntegrationsRepo } from "../repo/integrations.js";

export type Tone = "on" | "partly" | "off";

export interface MapInput {
  id: string;
  label: string;
  /** agent: read by the AI agent, then reviewed. review: straight to a person. hub: compared only, never stored. osm: its own database. */
  to: "agent" | "review" | "hub" | "osm";
  tag: "SENDS" | "API" | "RSS" | "PAGE" | "COMPARE";
  tone: Tone;
  status: string;
}

type Row = Awaited<ReturnType<IntegrationsRepo["list"]>>[number];

/** Says what is true now, so nothing looks connected when no data is moving. */
export function integrationStatus(i: Row, hasAgent: boolean): { tone: Tone; status: string } {
  if (i.source_status !== "approved") return { tone: "off", status: "Source needs approval" };
  if (!i.enabled) return { tone: "off", status: "Off" };
  if (i.kind === "push") return i.records > 0 ? { tone: "on", status: "Working" } : { tone: "partly", status: "Ready, nothing received yet" };
  if (i.purpose === "compare") return { tone: "partly", status: "Connected, comparing not built yet" };
  if (i.last_run_ok === 0) return { tone: "partly", status: "Last run failed" };
  if (i.waiting > 0 && !hasAgent) return { tone: "partly", status: `${i.waiting} waiting, no agent connected` };
  if (!i.last_run_at) return { tone: "partly", status: "Ready, not run yet" };
  return { tone: "on", status: i.waiting > 0 ? `Working, ${i.waiting} to read` : "Working" };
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
  const [integrations, agent, counts, osm] = await Promise.all([
    new IntegrationsRepo(db).list(),
    agentState(db),
    db.first<Record<"direct" | "records30" | "open" | "pending" | "venues" | "courses" | "equipment" | "keys", number>>(
      `SELECT
        (SELECT COUNT(DISTINCT source_id) FROM source_records WHERE integration_id IS NULL) AS direct,
        (SELECT COUNT(*) FROM source_records WHERE created_at >= ?) AS records30,
        (SELECT COUNT(*) FROM proposals WHERE state = 'needs_review') AS open,
        (SELECT COUNT(*) FROM claims WHERE status = 'pending') AS pending,
        (SELECT COUNT(*) FROM venues WHERE status = 'published') AS venues,
        (SELECT COUNT(*) FROM courses WHERE status = 'published') AS courses,
        (SELECT COUNT(*) FROM equipment_models WHERE status = 'published') AS equipment,
        (SELECT COUNT(*) FROM api_tokens WHERE scope = 'read_api' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)) AS keys`,
      [since, new Date().toISOString()],
    ),
    new D1Adapter(env.OSM_DB).first<{ n: number }>("SELECT COUNT(*) AS n FROM osm_features"),
  ]);
  const c = counts!;
  const inputs: MapInput[] = integrations.map((i) => ({
    id: i.id, label: i.name, ...integrationStatus(i, agent.keys > 0),
    to: i.source_kind === "osm" ? "osm" : i.purpose === "compare" ? "hub" : i.kind === "push" ? "review" : "agent",
    tag: i.kind === "push" ? "SENDS" : i.purpose === "compare" ? "COMPARE" : (i.kind.toUpperCase() as "API" | "RSS" | "PAGE"),
  }));
  if (c.direct > 0) inputs.push({ id: "direct", label: "Direct submissions", to: "review", tag: "SENDS", tone: "on", status: `Working, ${c.direct} ${c.direct === 1 ? "source" : "sources"}` });

  const published = c.venues + c.courses + c.equipment > 0;
  const api: Tone = c.keys === 0 ? "off" : published ? "on" : "partly";
  return {
    checked_at: new Date().toISOString(),
    inputs,
    agent,
    review: { proposals: c.open, values: c.pending },
    hub: { venues: c.venues, courses: c.courses, equipment: c.equipment },
    osm: { features: osm?.n ?? 0 },
    outputs: [
      { id: "api", label: "Data API", tone: api },
      { id: "changes", label: "Changes feed", tone: api },
      { id: "export", label: "Bulk export", tone: api },
      { id: "osm", label: "OSM API", tone: (env.OSM_API_ENABLED === "true" ? "on" : "off") as Tone },
    ],
    keys: c.keys,
    records_30_days: c.records30,
  };
}
