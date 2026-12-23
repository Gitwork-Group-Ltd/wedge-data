import { useState, type ReactNode } from "react";
import type { DataMapData, MapTone } from "../api.js";

/**
 * How it fits together, after Dispatch's knowledge base map in Foundry. The agent reads pages, feeds
 * and APIs; a person reviews; then values reach the hub. Compare-only providers skip both because
 * nothing is stored. OpenStreetMap runs in its own lane and never joins. Small dashes travel along
 * anything connected, and can be paused.
 */
const line = (t: MapTone) => `line line-${t}`;
const spot = (t: MapTone) => `spot spot-${t}`;
export const TONE_WORD: Record<MapTone, string> = { on: "Working", partly: "Partly connected", off: "Off or not set up" };
const n = (v: number, one: string, many = `${one}s`) => `${v.toLocaleString("en-GB")} ${v === 1 ? one : many}`;
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

const cy = (b: { y: number; h: number }) => b.y + b.h / 2;

export function DataMap({ data: d }: { data: DataMapData }) {
  const [paused, setPaused] = useState(false);
  const W = 860, rowH = 36, pillH = 28, top = 14;
  const src = { x: 1, w: 226 };
  const inputs = [...d.inputs].sort((a, b) => order(a.to) - order(b.to));
  const height = Math.max(top * 2 + inputs.length * rowH - (rowH - pillH), 456);
  const agent = { x: 312, y: top, w: 176, h: 58 };
  const review = { x: 312, y: agent.y + agent.h + 30, w: 176, h: 58 };
  // The paid provider, OpenStreetMap and Wedge's notes each keep to their own lane, below review.
  const notes = { x: 312, y: height - top - 48, w: 176, h: 48 };
  const osm = { x: 312, y: notes.y - 62, w: 176, h: 48 };
  const licensed = { x: 312, y: osm.y - 62, w: 176, h: 48 };
  const hub = { x: 544, y: cy(review) - 36, w: 160, h: 72 };
  const out = { x: 745, w: 114, h: 28 };
  const flow = (x1: number, y1: number, x2: number, y2: number) => `M ${x1} ${y1} C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}`;

  const reviewTone: MapTone = d.review.values + d.review.lists > 0 || d.hub.courses + d.hub.venues > 0 ? "on" : inputs.some((i) => i.to === "review" || i.to === "agent") ? "partly" : "off";
  // Compare-only lines pass under review and join the hub from below.
  const under = review.y + review.h + 11;
  const compare = (y: number) => `M ${src.x + src.w} ${y} C ${src.x + src.w + 36} ${y}, ${agent.x - 36} ${under}, ${agent.x} ${under} L ${review.x + review.w} ${under} C ${hub.x + 20} ${under}, ${hub.x + 28} ${under}, ${hub.x + 28} ${hub.y + hub.h}`;
  const osmTone: MapTone = d.osm.courses > 0 ? "on" : "off";
  const outs = d.outputs.filter((o) => o.id !== "osm").map((o, i, all) => ({ ...o, y: cy(hub) - out.h / 2 + (i - (all.length - 1) / 2) * 38 }));
  const osmOut = d.outputs.find((o) => o.id === "osm");
  const target = { agent, review, hub, osm, licensed, notes };
  const licTone: MapTone = d.licensed.clubs > 0 ? "on" : "off";

  let lane = 0;
  const Line = ({ path, tone }: { path: string; tone: MapTone }) => (
    <>
      <path d={path} className={line(tone)} />
      {tone !== "off" && <path className={`packet ${line(tone)}`} d={path} pathLength={100} strokeDasharray="2 98" style={{ animationDelay: `${-(lane++ * 0.37) % 2.8}s` }} />}
    </>
  );

  const published = [d.hub.courses && n(d.hub.courses, "course"), d.hub.venues && n(d.hub.venues, "venue"), d.hub.equipment && n(d.hub.equipment, "club")].filter(Boolean).join(", ") || "Nothing published yet";
  const waiting = [d.review.lists && `${n(d.review.lists, "list")}`, d.review.proposals && n(d.review.proposals, "proposal")].filter(Boolean).join(", ") || "Queue clear";
  const toRead = d.agent.queued + d.agent.reading;
  const agentWord = d.agent.keys === 0 ? (toRead ? `Not connected, ${toRead} to read` : "Not connected yet") : toRead ? `${n(toRead, "page")} to read` : d.agent.last_seen ? "Nothing left to read" : "Key made, not seen yet";
  const summary = `Inputs: ${inputs.map((i) => `${i.label}, ${i.status.toLowerCase()}`).join("; ") || "none connected"}. AI agent: ${agentWord.toLowerCase()}. In review: ${waiting}. Hub: ${published}. Paid provider, kept separate: ${n(d.licensed.clubs, "club")}, ${n(d.licensed.cards, "scorecard")}. OpenStreetMap, kept separate: ${n(d.osm.holes, "hole")} on ${n(d.osm.courses, "course")}. Knowledge, kept separate: ${n(d.notes.count, "note")}. Outputs: ${d.outputs.map((o) => `${o.label}, ${TONE_WORD[o.tone].toLowerCase()}`).join("; ")}.`;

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
              <rect x={src.x} y={y} width={src.w} height={pillH} rx={8} className="map-node" />
              <circle cx={src.x + 12} cy={y + pillH / 2} r={3} className={spot(i.tone)} />
              <text x={src.x + 22} y={y + 18} className={i.tone === "off" ? "map-soft" : undefined}>{cut(i.label, 29 - i.tag.length)}</text>
              <text x={src.x + src.w - 8} y={y + 17.5} textAnchor="end" className="map-small map-soft">{i.tag}</text>
            </g>
          );
        })}
        {inputs.length === 0 && (
          <g>
            <Line path={flow(src.x + src.w, top + 12, agent.x, cy(agent))} tone="off" />
            <rect x={src.x} y={top} width={src.w} height={pillH} rx={8} className="map-node" strokeDasharray="3 3" />
            <text x={src.x + 12} y={top + 18} className="map-soft">Nothing connected yet</text>
          </g>
        )}

        <Line tone={d.agent.tone} path={`M ${agent.x + agent.w / 2} ${agent.y + agent.h} L ${review.x + review.w / 2} ${review.y}`} />
        <rect x={agent.x} y={agent.y} width={agent.w} height={agent.h} rx={8} className="map-node" strokeDasharray={d.agent.tone === "off" ? "3 3" : undefined} />
        <circle cx={agent.x + agent.w - 14} cy={agent.y + 19} r={3} className={spot(d.agent.tone)} />
        <text x={agent.x + 14} y={agent.y + 23} className="map-head">AI agent</text>
        <text x={agent.x + 14} y={agent.y + 40} className="map-soft">{agentWord}</text>

        <Line tone={reviewTone} path={`M ${review.x + review.w} ${cy(review)} L ${hub.x} ${cy(hub)}`} />
        <g>
          <rect x={review.x} y={review.y} width={review.w} height={review.h} rx={8} className="map-node" />
          <text x={review.x + 14} y={review.y + 23} className="map-head">Review</text>
          <text x={review.x + 14} y={review.y + 40} className="map-soft">{waiting}</text>
        </g>

        {outs.map((o) => <Out key={o.id} label={o.label} x={out.x} y={o.y} w={out.w} h={out.h} tone={o.tone}><Line path={flow(hub.x + hub.w, cy(hub), out.x, o.y + out.h / 2)} tone={o.tone} /></Out>)}

        <g>
          <rect x={hub.x} y={hub.y} width={hub.w} height={hub.h} rx={8} className="map-hub" />
          <text x={hub.x + 14} y={hub.y + 30} className="map-head map-on-white">Golf Data Hub</text>
          <text x={hub.x + 14} y={hub.y + 48} className="map-on-white">{cut(published, 23)}</text>
        </g>

        {osmOut && <Out label={osmOut.label} x={out.x} y={cy(osm) - out.h / 2} w={out.w} h={out.h} tone={osmOut.tone}><Line path={flow(osm.x + osm.w, cy(osm), out.x, cy(osm))} tone={osmTone === "off" ? "off" : osmOut.tone} /></Out>}
        <rect x={osm.x} y={osm.y} width={osm.w} height={osm.h} rx={8} className="map-node" strokeDasharray={osmTone === "off" ? "3 3" : undefined} />
        <text x={osm.x + 14} y={osm.y + 18} className="map-head">OpenStreetMap</text>
        <text x={osm.x + 14} y={osm.y + 33} className="map-soft">{d.osm.courses ? `${n(d.osm.holes, "hole")} on ${n(d.osm.courses, "course")}` : "Kept separate, empty"}</text>

        <Out label="Assistants" x={out.x} y={cy(notes) - out.h / 2} w={out.w} h={out.h} tone={d.notes.tone}><Line path={flow(notes.x + notes.w, cy(notes), out.x, cy(notes))} tone={d.notes.tone} /></Out>
        <rect x={notes.x} y={notes.y} width={notes.w} height={notes.h} rx={8} className="map-node" strokeDasharray={d.notes.count ? undefined : "3 3"} />
        <text x={notes.x + 14} y={notes.y + 18} className="map-head">Knowledge</text>
        <text x={notes.x + 14} y={notes.y + 33} className="map-soft">{d.notes.count ? n(d.notes.count, "note") : "Kept separate, empty"}</text>

        <Out label="Wedge app" x={out.x} y={cy(licensed) - out.h / 2} w={out.w} h={out.h} tone="off"><Line path={flow(licensed.x + licensed.w, cy(licensed), out.x, cy(licensed))} tone="off" /></Out>
        <rect x={licensed.x} y={licensed.y} width={licensed.w} height={licensed.h} rx={8} className="map-node" strokeDasharray={licTone === "off" ? "3 3" : undefined} />
        <text x={licensed.x + 14} y={licensed.y + 18} className="map-head">Paid provider</text>
        <text x={licensed.x + 14} y={licensed.y + 33} className="map-soft">{d.licensed.clubs ? `${n(d.licensed.clubs, "club")}, ${n(d.licensed.cards, "card")}` : "Kept separate, empty"}</text>
      </svg>
    </div>
    </div>
  );
}

const order = (to: string) => ["agent", "review", "hub", "licensed", "osm", "notes"].indexOf(to);

function Out({ label, x, y, w, h, tone, children }: { label: string; x: number; y: number; w: number; h: number; tone: MapTone; children: ReactNode }) {
  return (
    <g>
      {children}
      <rect x={x} y={y} width={w} height={h} rx={8} className="map-node" />
      <text x={x + 10} y={y + 18} className={tone === "off" ? "map-soft" : undefined}>{label}</text>
    </g>
  );
}

export function MapLegend({ data }: { data: DataMapData }) {
  return (
    <div className="legend">
      {(["on", "partly", "off"] as const).map((t) => (
        <span key={t}>
          <svg aria-hidden="true" width="32" height="16" viewBox="0 0 32 16"><line x1="3" y1="8" x2="29" y2="8" className={line(t)} strokeWidth="2" /></svg>
          {TONE_WORD[t]} <span>{data.inputs.filter((i) => i.tone === t).length}</span>
        </span>
      ))}
      <span className="end">{n(data.records_30_days, "record")} in 30 days</span>
    </div>
  );
}
