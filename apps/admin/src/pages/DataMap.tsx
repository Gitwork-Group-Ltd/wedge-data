import { useState, type ReactNode } from "react";
import type { DataMapData, MapTone } from "../api.js";

/**
 * How it fits together, after Dispatch's knowledge base map in Foundry. The agent reads pages, feeds
 * and APIs; a person reviews; then values reach the hub. Compare-only providers skip both because
 * nothing is stored. OpenStreetMap runs in its own lane and never joins. Small dashes travel along
 * anything connected, and can be paused.
 */
const STROKE: Record<MapTone, string> = { on: "var(--brand)", partly: "var(--amber)", off: "var(--faint)" };
const DOT: Record<MapTone, string> = { on: "var(--ok-dot)", partly: "var(--amber)", off: "var(--faint)" };
export const TONE_WORD: Record<MapTone, string> = { on: "Working", partly: "Partly connected", off: "Off or not set up" };
const n = (v: number, one: string, many = `${one}s`) => `${v.toLocaleString("en-GB")} ${v === 1 ? one : many}`;
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

const cy = (b: { y: number; h: number }) => b.y + b.h / 2;

export function DataMap({ data: d }: { data: DataMapData }) {
  const [paused, setPaused] = useState(false);
  const W = 760, rowH = 30, pillH = 24, top = 14;
  const src = { x: 8, w: 190 };
  const inputs = [...d.inputs].sort((a, b) => order(a.to) - order(b.to));
  const height = Math.max(top * 2 + inputs.length * rowH - (rowH - pillH), 250);
  const agent = { x: 270, y: top, w: 160, h: 54 };
  const review = { x: 270, y: agent.y + agent.h + 30, w: 160, h: 54 };
  const osm = { x: 270, y: height - top - 44, w: 160, h: 44 };
  const hub = { x: 478, y: cy(review) - 34, w: 128, h: 68 };
  const out = { x: 640, w: 114, h: 26 };
  const flow = (x1: number, y1: number, x2: number, y2: number) => `M ${x1} ${y1} C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}`;

  const reviewTone: MapTone = d.review.values > 0 || d.hub.courses + d.hub.venues > 0 ? "on" : inputs.some((i) => i.to === "review" || i.to === "agent") ? "partly" : "off";
  // Compare-only lines pass under review and join the hub from below.
  const under = review.y + review.h + 11;
  const compare = (y: number) => `M ${src.x + src.w} ${y} C ${src.x + src.w + 36} ${y}, ${agent.x - 36} ${under}, ${agent.x} ${under} L ${review.x + review.w} ${under} C ${hub.x + 20} ${under}, ${hub.x + 28} ${under}, ${hub.x + 28} ${hub.y + hub.h}`;
  const osmTone: MapTone = d.osm.features > 0 ? "on" : "off";
  const outs = d.outputs.filter((o) => o.id !== "osm").map((o, i, all) => ({ ...o, y: cy(hub) - out.h / 2 + (i - (all.length - 1) / 2) * 34 }));
  const osmOut = d.outputs.find((o) => o.id === "osm");
  const target = { agent, review, hub, osm };

  let lane = 0;
  const Line = ({ path, tone }: { path: string; tone: MapTone }) => (
    <>
      <path d={path} fill="none" stroke={STROKE[tone]} strokeWidth={tone === "off" ? 1 : 1.25} strokeDasharray={tone === "off" ? "3 4" : undefined} opacity={tone === "off" ? 0.6 : 0.45} />
      {tone !== "off" && <path className="packet" d={path} pathLength={100} fill="none" stroke={STROKE[tone]} strokeWidth={3.5} strokeLinecap="round" strokeDasharray="2 98" style={{ animationDelay: `${-(lane++ * 0.37) % 2.8}s` }} />}
    </>
  );

  const published = [d.hub.courses && n(d.hub.courses, "course"), d.hub.venues && n(d.hub.venues, "venue"), d.hub.equipment && n(d.hub.equipment, "club")].filter(Boolean).join(", ") || "Nothing published yet";
  const waiting = d.review.proposals ? `${n(d.review.proposals, "proposal")}, ${n(d.review.values, "value")}` : "Queue clear";
  const toRead = d.agent.queued + d.agent.reading;
  const agentWord = d.agent.keys === 0 ? (toRead ? `Not connected, ${toRead} to read` : "Not connected yet") : toRead ? `${n(toRead, "page")} to read` : d.agent.last_seen ? "Nothing left to read" : "Key made, not seen yet";
  const summary = `Inputs: ${inputs.map((i) => `${i.label}, ${i.status.toLowerCase()}`).join("; ") || "none connected"}. AI agent: ${agentWord.toLowerCase()}. In review: ${waiting}. Hub: ${published}. Outputs: ${d.outputs.map((o) => `${o.label}, ${TONE_WORD[o.tone].toLowerCase()}`).join("; ")}.`;

  return (
    <div className="map-frame">
    <button className="link map-pause" onClick={() => setPaused(!paused)}>{paused ? "Play motion" : "Pause motion"}</button>
    <div className={paused ? "map is-paused" : "map"} tabIndex={0} role="region" aria-label="Data map">
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={summary}>
        {inputs.map((i, row) => {
          const y = top + row * rowH;
          const to = target[i.to];
          return (
            <g key={i.id}>
              <title>{`${i.label}: ${i.status}`}</title>
              <Line path={i.to === "hub" ? compare(y + pillH / 2) : flow(src.x + src.w, y + pillH / 2, to.x, cy(to))} tone={i.tone} />
              <rect x={src.x} y={y} width={src.w} height={pillH} rx={6} fill="var(--sheet)" stroke="var(--edge)" />
              <circle cx={src.x + 12} cy={y + pillH / 2} r={3} fill={DOT[i.tone]} />
              <text x={src.x + 22} y={y + 15.8} fontSize={11.5} fill={i.tone === "off" ? "var(--soft)" : "var(--ink)"}>{cut(i.label, 29 - Math.round(i.tag.length * 1.5))}</text>
              <text x={src.x + src.w - 8} y={y + 15.3} fontSize={8.5} letterSpacing={0.6} textAnchor="end" className="mono" fill="var(--soft)">{i.tag}</text>
            </g>
          );
        })}
        {inputs.length === 0 && (
          <g>
            <Line path={flow(src.x + src.w, top + 12, agent.x, cy(agent))} tone="off" />
            <rect x={src.x} y={top} width={src.w} height={pillH} rx={6} fill="var(--sheet)" stroke="var(--edge)" strokeDasharray="3 3" />
            <text x={src.x + 12} y={top + 15.8} fontSize={11.5} fill="var(--soft)">Nothing connected yet</text>
          </g>
        )}

        <Line tone={d.agent.tone} path={`M ${agent.x + agent.w / 2} ${agent.y + agent.h} L ${review.x + review.w / 2} ${review.y}`} />
        <rect x={agent.x} y={agent.y} width={agent.w} height={agent.h} rx={10} fill="var(--brand-soft)" stroke="var(--brand-edge)" strokeDasharray={d.agent.tone === "off" ? "3 3" : undefined} />
        <circle cx={agent.x + agent.w - 14} cy={agent.y + 19} r={3} fill={DOT[d.agent.tone]} />
        <text x={agent.x + 14} y={agent.y + 23} fontSize={13} fontWeight={600} fill="var(--ink)">AI agent</text>
        <text x={agent.x + 14} y={agent.y + 40} fontSize={10} fill="var(--soft)">{agentWord}</text>

        <Line tone={reviewTone} path={`M ${review.x + review.w} ${cy(review)} L ${hub.x} ${cy(hub)}`} />
        <g>
          <rect x={review.x} y={review.y} width={review.w} height={review.h} rx={10} fill="var(--brand-soft)" stroke="var(--brand-edge)" />
          <text x={review.x + 14} y={review.y + 23} fontSize={13} fontWeight={600} fill="var(--ink)">Review</text>
          <text x={review.x + 14} y={review.y + 40} fontSize={10} fill="var(--soft)">{waiting}</text>
        </g>

        {outs.map((o) => <Out key={o.id} label={o.label} x={out.x} y={o.y} w={out.w} h={out.h} tone={o.tone}><Line path={flow(hub.x + hub.w, cy(hub), out.x, o.y + out.h / 2)} tone={o.tone} /></Out>)}

        <g>
          <rect x={hub.x} y={hub.y} width={hub.w} height={hub.h} rx={12} fill="var(--hub)" />
          <text x={hub.x + 14} y={hub.y + 30} fontSize={13.5} fontWeight={600} fill="#fff">Golf Data Hub</text>
          <text x={hub.x + 14} y={hub.y + 48} fontSize={10} fill="#fff">{cut(published, 22)}</text>
        </g>

        {osmOut && <Out label={osmOut.label} x={out.x} y={cy(osm) - out.h / 2} w={out.w} h={out.h} tone={osmOut.tone}><Line path={flow(osm.x + osm.w, cy(osm), out.x, cy(osm))} tone={osmTone === "off" ? "off" : osmOut.tone} /></Out>}
        <rect x={osm.x} y={osm.y} width={osm.w} height={osm.h} rx={10} fill="var(--sheet)" stroke="var(--edge)" strokeDasharray={osmTone === "off" ? "3 3" : undefined} />
        <text x={osm.x + 14} y={osm.y + 18} fontSize={12} fontWeight={600} fill="var(--ink)">OpenStreetMap layer</text>
        <text x={osm.x + 14} y={osm.y + 33} fontSize={10} fill="var(--soft)">{d.osm.features ? `${n(d.osm.features, "feature")}, separate` : "Kept separate, empty"}</text>
      </svg>
    </div>
    </div>
  );
}

const order = (to: string) => ["agent", "review", "hub", "osm"].indexOf(to);

function Out({ label, x, y, w, h, tone, children }: { label: string; x: number; y: number; w: number; h: number; tone: MapTone; children: ReactNode }) {
  return (
    <g>
      {children}
      <rect x={x} y={y} width={w} height={h} rx={6} fill="var(--sheet)" stroke="var(--edge)" />
      <text x={x + 10} y={y + 17} fontSize={11} fill={tone === "off" ? "var(--soft)" : "var(--ink)"}>{label}</text>
    </g>
  );
}

export function MapLegend({ data }: { data: DataMapData }) {
  return (
    <div className="legend">
      {(["on", "partly", "off"] as const).map((t) => (
        <span key={t}>
          <svg aria-hidden="true" width="18" height="6" viewBox="0 0 18 6"><line x1="1" y1="3" x2="17" y2="3" stroke={STROKE[t]} strokeWidth={t === "off" ? 1.25 : 2} strokeDasharray={t === "off" ? "3 3" : undefined} strokeLinecap="round" /></svg>
          {TONE_WORD[t]} <span className="mono">{data.inputs.filter((i) => i.tone === t).length}</span>
        </span>
      ))}
      <span className="mono end">{n(data.records_30_days, "record")} in 30 days</span>
    </div>
  );
}
