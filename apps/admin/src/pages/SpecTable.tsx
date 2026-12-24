import type { ClaimValue } from "@hub/schema";

export interface SpecRow { key: string; values: Record<string, { now: ClaimValue; was?: ClaimValue | null; conflict?: boolean } | undefined> }

const COLUMNS: [string, string, string][] = [
  ["club", "Club", ""], ["loft_deg", "Loft", "°"], ["lie_deg", "Lie", "°"], ["length_in", "Length", " in"], ["bounce_deg", "Bounce", "°"], ["offset_mm", "Offset", " mm"],
  ["head_volume_cc", "Head", " cc"], ["head_weight_g", "Weight", " g"], ["face_angle", "Face angle", ""], ["hosel", "Hosel", ""], ["flex", "Flex", ""], ["handedness", "Hand", ""],
];
export const CATEGORY: Record<string, string> = { driver: "Driver", fairway_wood: "Fairway wood", hybrid: "Hybrid", irons: "Irons", wedge: "Wedge", putter: "Putter", set: "Full set", other: "Other" };
const HAND: Record<string, string> = { right: "Right", left: "Left", both: "Right and left" };

/** Specs laid out as a maker prints them, so a reviewer can compare the two at a glance. */
export function SpecTable({ rows }: { rows: SpecRow[] }) {
  if (rows.length === 0) return <p className="muted">No lofts or lengths. This maker may not publish them.</p>;
  const cols = COLUMNS.filter(([f]) => rows.some((r) => r.values[f]));
  const named = cols[0]?.[0] === "club";
  const show = (f: string, unit: string, v: ClaimValue) => (f === "handedness" ? HAND[String(v)] ?? String(v) : `${v}${unit}`);
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Specification table">
      <table className="card spec">
        <thead><tr>{!named && <th scope="col">Option</th>}{cols.map(([f, label]) => <th key={f} scope="col">{label}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              {!named && <th scope="row">{r.key}</th>}
              {cols.map(([f, , unit], i) => {
                const c = r.values[f];
                const body = !c ? <span className="muted"><span aria-hidden="true">·</span><span className="visually-hidden">Missing</span></span>
                  : c.conflict ? <span className="cell-conflict">Conflict</span>
                  : c.was !== undefined && c.was !== null && c.was !== c.now ? <span className="cell-changed"><del><span className="visually-hidden">was </span>{show(f, unit, c.was)}</del> <ins>{show(f, unit, c.now)}</ins></span>
                  : show(f, unit, c.now);
                return named && i === 0 ? <th key={f} scope="row">{c ? body : r.key}</th> : <td key={f}>{body}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
