import { decodeLine, guideFor, summary, type HoleGuide } from "@hub/scoring";
import { useId, useMemo, useState } from "react";
import type { MapHole, OsmCourse } from "../api.js";
import { plural } from "../ui.js";

type Pt = [number, number];

const LAYERS = ["edge", "water", "fairway", "tee", "green", "bunker"] as const;
const metres = (l: Pt[]) => l.slice(1).reduce((n, p, i) => { const q = l[i]!, r = Math.PI / 180; return n + 6371000 * Math.hypot((p[0] - q[0]) * r, (p[1] - q[1]) * r * Math.cos(p[0] * r)); }, 0);

/** The course drawn from OpenStreetMap shapes. No map tiles, so nothing is fetched from anyone else. */
export function CourseMap({ course }: { course: OsmCourse }) {
  const [on, setOn] = useState<number | null>(null);
  const title = useId();
  const drawn = useMemo(() => {
    const holes = course.holes_list.map((h) => ({ ...h, pts: decodeLine(h.line) }));
    const shapes = LAYERS.map((k) => ({ k, rings: (course.shapes[k] ?? []).map(decodeLine) }));
    const all = shapes.flatMap((s) => s.rings.flat()).concat(holes.flatMap((h) => h.pts));
    return { holes, shapes, all };
  }, [course]);
  const picked = on === null ? null : drawn.holes[on] ?? null;
  const pts = picked ? picked.pts : drawn.all;
  if (!pts.length) return null;
  const lats = pts.map((p) => p[0]), lons = pts.map((p) => p[1]);
  const min = (a: number[]) => a.reduce((x, y) => Math.min(x, y)), max = (a: number[]) => a.reduce((x, y) => Math.max(x, y));
  const midLat = (min(lats) + max(lats)) / 2, midLon = (min(lons) + max(lons)) / 2, k = Math.cos((midLat * Math.PI) / 180);
  // One unit is a metre, so line widths and the frame mean the same at every size.
  const xy = ([la, lo]: Pt) => [(lo - midLon) * 111320 * k, (midLat - la) * 110574] as const;
  const pad = picked ? 60 : 30;
  const w = Math.max((max(lons) - min(lons)) * 111320 * k + pad * 2, 160), h = Math.max((max(lats) - min(lats)) * 110574 + pad * 2, 160, w * 0.45);
  const path = (r: Pt[]) => `M${r.map((p) => xy(p).map((n) => n.toFixed(1)).join(" ")).join("L")}Z`;
  const size = Math.max(w, h) / 48;
  const label = (x: MapHole) => x.n ?? x.ref ?? "?";
  const say = picked ? `Hole ${label(picked)}` : `${course.name ?? "Course"} from above, ${plural(course.holes, "hole")}`;
  return (
    <figure className="course-map">
      <svg role="img" aria-labelledby={title} viewBox={`${-w / 2} ${-h / 2} ${w} ${h}`}>
        <title id={title}>{say}</title>
        {drawn.shapes.map(({ k: kind, rings }) => rings.length > 0 && <path key={kind} className={`m-${kind}`} d={rings.map(path).join("")} />)}
        {drawn.holes.map((x, i) => {
          const line = x.pts.map((p) => xy(p).map((n) => n.toFixed(1)).join(",")).join(" ");
          const [tx, ty] = xy(x.pts[0]!);
          const dim = picked && i !== on;
          return (
            <g key={i} className={dim ? "m-dim" : undefined}>
              <polyline className="m-line" points={line} strokeWidth={size / 7} />
              <circle className="m-dot" cx={tx} cy={ty} r={size * 0.75} />
              <text className="m-num" x={tx} y={ty} fontSize={size * 0.95} textAnchor="middle" dominantBaseline="central">{label(x)}</text>
            </g>
          );
        })}
      </svg>
      {drawn.holes.length > 0 && (
        <div className="seg" role="group" aria-label="Show one hole">
          <button aria-pressed={on === null} onClick={() => setOn(null)}>All</button>
          {drawn.holes.map((x, i) => <button key={i} aria-pressed={on === i} aria-label={`Hole ${label(x)}${x.course ? `, ${x.course}` : ""}`} onClick={() => setOn(on === i ? null : i)}>{label(x)}</button>)}
        </div>
      )}
      {picked && <p role="status">Hole {label(picked)}{picked.course && `, ${picked.course}`}. {[picked.par && `Par ${picked.par}`, picked.si && `stroke index ${picked.si}`, `about ${Math.round(metres(picked.pts) * 1.0936)} yards along the line of play`].filter(Boolean).join(", ")}.</p>}
      <figcaption className="muted">
        {[plural(course.greens, "green"), plural(course.tees, "tee"), plural((course.shapes.bunker ?? []).length, "bunker"), `par on ${course.holes_par} of ${course.holes} holes`].join(", ")}.{" "}
        Map data <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer noopener">© OpenStreetMap contributors<span className="visually-hidden"> (opens in a new tab)</span></a>, ODbL. Kept in its own database.
      </figcaption>
    </figure>
  );
}

const yards = (m: number) => Math.round(m * 1.0936);
const label = (h: HoleGuide) => h.n ?? h.ref ?? "?";
const tees = (h: HoleGuide) => (h.tees_m.length > 1 ? `${yards(h.tees_m.at(-1)!)} to ${yards(h.tees_m[0]!)}` : h.tees_m.length ? String(yards(h.tees_m[0]!)) : `${yards(h.length_m)}`);
const watch = (h: HoleGuide) => [
  h.dogleg && `bends ${h.dogleg.way} at ${yards(h.dogleg.at_m)}`,
  h.water && (h.water.carry_m ? `water to carry, clear at ${yards(h.water.carry_m)}` : `water from ${yards(h.water.from_m)}`),
  h.bunkers.fairway > 0 && plural(h.bunkers.fairway, "fairway bunker"), h.bunkers.green > 0 && plural(h.bunkers.green, "greenside bunker"),
  h.climb_m !== null && Math.abs(h.climb_m) >= 3 && `${h.climb_m > 0 ? "up" : "down"} ${Math.abs(Math.round(h.climb_m))} m`,
].filter(Boolean).join(", ");

/** How each hole plays, worked out from the map. Measured, so it won't match the card to the yard. */
export function HoleTable({ course }: { course: OsmCourse }) {
  const id = useId();
  const holes = useMemo(() => guideFor(course.holes_list, course.shapes, course.climbs ?? null), [course]);
  if (holes.length < 3) return null;
  const s = summary(holes), several = new Set(holes.map((h) => h.course)).size > 1;
  return (
    <details className="recipe"><summary id={id}>Hole by hole<span className="muted">{[s.par && `Par ${s.par}`, `${yards(s.length_m).toLocaleString("en-GB")} yards measured on the map`].filter(Boolean).join(", ")}</span></summary>
      <div className="table-wrap" tabIndex={0} role="region" aria-labelledby={id}>
        <table className="figures holes">
          <thead><tr>{several && <th scope="col">Course</th>}<th scope="col">Hole</th><th scope="col">Par</th><th scope="col">Stroke index</th><th scope="col">Yards</th><th scope="col">Green, deep × wide</th><th scope="col">What to watch</th></tr></thead>
          <tbody>{holes.map((h, i) => (
            <tr key={i}>{several && <td>{h.course ?? "–"}</td>}<th scope="row">{label(h)}</th><td>{h.par ?? "–"}</td><td>{h.si ?? "–"}</td><td>{tees(h)}</td><td>{h.green ? `${yards(h.green.depth_m)} × ${yards(h.green.width_m)}` : "–"}</td><td>{watch(h) || "–"}</td></tr>
          ))}</tbody>
        </table>
      </div>
      <p className="muted">Yards are measured from each tee to the green, so expect a few yards' difference from the card. All distances are in yards, along the line of play. Worked out from the OpenStreetMap shapes above, © OpenStreetMap contributors.</p>
    </details>
  );
}
