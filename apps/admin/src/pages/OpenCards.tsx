import type { OpenCard } from "../api.js";
import { fmtDate, plural } from "../ui.js";
import { Scorecard } from "./Scorecard.js";

const rated = (r: OpenCard["card"]["tees"][number]["ratings"][number]) => [r.who === "men" ? "Men" : r.who === "women" ? "Women" : null, r.rating !== null && `course rating ${r.rating.toFixed(1)}`, r.slope !== null && `slope ${r.slope}`].filter(Boolean).join(", ");

/** Scorecards kept beside the maps, under the same open licence. A club with three nines has one for each pair, so they fold away. */
export function OpenCards({ list }: { list: OpenCard[] }) {
  if (!list.length) return null;
  return (
    <section className="panel">
      <div className="section-head"><h2>{list.length === 1 ? "Open scorecard" : "Open scorecards"}</h2></div>
      {list.map((c, i) => {
        const odd = c.card.tees.flatMap((t) => Object.entries(t.pars ?? {}).map(([hole, par]) => `hole ${hole} is a par ${par} from ${t.name}`));
        return (
          <details className="recipe" key={c.id} open={i === 0}>
            <summary>{c.name}<span className="muted">{[plural(c.holes, "hole"), c.par && `par ${c.par}`, `${c.card.tees[0]!.yards.toLocaleString("en-GB")} yards from ${c.card.tees[0]!.name}`].filter(Boolean).join(", ")}</span></summary>
            <Scorecard unit="yards" tees={c.card.tees.map((t, j) => ({ id: String(j), name: t.name }))}
              holes={c.card.par.map((p, h) => ({ number: h + 1, par: { now: p }, si: { now: c.card.si?.[h] ?? null }, tees: Object.fromEntries(c.card.tees.map((t, j) => [String(j), { length: { now: t.lengths[h] } }])) }))} />
            {c.card.tees.some((t) => t.ratings.length > 0) && <dl className="details ratings">{c.card.tees.filter((t) => t.ratings.length > 0).map((t) => <div key={t.name}><dt>{t.name} tees</dt><dd>{t.ratings.map(rated).join(". ")}</dd></div>)}</dl>}
            {c.card.par_w && <p className="muted">Women's par is {c.card.par_w.reduce((a, b) => a + b, 0)}: {c.card.par_w.flatMap((p, h) => (p !== c.card.par[h] ? [`hole ${h + 1} is a par ${p}`] : [])).join(", ")}.</p>}
            {odd.length > 0 && <p className="muted">On this card, {odd.join(", ")}.</p>}
          </details>
        );
      })}
      <p className="muted">
        Course data from <a href="https://lukeheide.com/sports/yardage-hub" target="_blank" rel="noreferrer noopener">yardage-hub<span className="visually-hidden"> (opens in a new tab)</span></a>, {fmtDate(list[0]!.data_date)}, including OpenStreetMap data (<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer noopener">© OpenStreetMap contributors<span className="visually-hidden"> (opens in a new tab)</span></a>), under the ODbL. Kept with the maps, in their own database.
      </p>
    </section>
  );
}
