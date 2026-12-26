import type { ReactNode } from "react";

type V = string | number | null | undefined;
export interface Cell { now: V; was?: V; conflict?: boolean }
/** `si` on the hole is for a card with one stroke index whichever tees you play from. */
export interface CardHole { number: number; par?: Cell; si?: Cell; tees: Record<string, { si?: Cell; length?: Cell }> }

function show(c: Cell | undefined): ReactNode {
  if (c?.conflict) return <span className="cell-conflict">Conflict</span>;
  if (!c || c.now === null || c.now === undefined) return <span className="muted"><span aria-hidden="true">·</span><span className="visually-hidden">Missing</span></span>;
  if (c.was !== undefined && c.was !== null && c.was !== c.now) return <span className="cell-changed"><del><span className="visually-hidden">was </span>{c.was}</del> <ins>{c.now}</ins></span>;
  return c.now;
}

/** The card as a golfer would read it, so a reviewer can check it against the source at a glance. */
export function Scorecard({ holes, tees, unit }: { holes: CardHole[]; tees: { id: string; name: string }[]; unit?: string }) {
  if (holes.length === 0) return <p className="muted">No hole data.</p>;
  const sum = (get: (h: CardHole) => Cell | undefined, of = holes) => {
    const v = of.map((h) => get(h)).map((c) => (c?.conflict ? null : c?.now));
    return v.every((x): x is number => typeof x === "number") ? v.reduce((a, b) => a + b, 0).toLocaleString("en-GB") : "";
  };
  // Golfers add a card up in two halves, but only a full one has them.
  const full = holes.length === 18, one = holes.some((h) => h.si);
  const wide = one ? 1 : 2;
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Scorecard table">
      <table className="card">
        <caption className="visually-hidden">Par, length{unit && ` in ${unit}`} and stroke index for each hole</caption>
        <thead>
          <tr><th scope="col" rowSpan={2}>Hole</th><th scope="col" rowSpan={2}>Par</th>{one && <th scope="col" rowSpan={2}>SI</th>}{tees.map((t) => <th key={t.id} scope={one ? "col" : "colgroup"} colSpan={wide}>{t.name}</th>)}</tr>
          <tr>{tees.flatMap((t) => [<th key={t.id + "l"} scope="col">{unit ? unit[0]!.toUpperCase() + unit.slice(1) : "Length"}</th>, one ? null : <th key={t.id + "s"} scope="col">SI</th>])}</tr>
        </thead>
        <tbody>
          {holes.map((h) => (
            <tr key={h.number}>
              <th scope="row">{h.number}</th><td>{show(h.par)}</td>{one && <td>{show(h.si)}</td>}
              {tees.flatMap((t) => [<td key={t.id + "l"}>{show(h.tees[t.id]?.length)}</td>, one ? null : <td key={t.id + "s"}>{show(h.tees[t.id]?.si)}</td>])}
            </tr>
          ))}
        </tbody>
        <tfoot>
          {(["Out", "In", "Total"] as const).filter((n) => n === "Total" || full).map((n) => {
            const of = n === "Out" ? holes.filter((h) => h.number <= 9) : n === "In" ? holes.filter((h) => h.number > 9) : holes;
            return <tr key={n}><th scope="row">{n}</th><td>{sum((h) => h.par, of)}</td>{one && <td />}{tees.flatMap((t) => [<td key={t.id + "l"}>{sum((h) => h.tees[t.id]?.length, of)}</td>, one ? null : <td key={t.id + "s"} />])}</tr>;
          })}
        </tfoot>
      </table>
    </div>
  );
}
