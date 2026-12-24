import { useState } from "react";
import { useLoad, type CardDetail, type OsmCourse } from "../api.js";
import { Empty, fmtDate, Loaded, plural, Tag, Title } from "../ui.js";
import { CourseMap } from "./CourseMap.js";
import { Scorecard } from "./Scorecard.js";

/** Pars on the card against pars on the map. Two sources that agree are worth more than one. */
function compare(par: (number | null)[], osm: OsmCourse[]) {
  let best: { same: number; both: number; differ: number[] } | null = null;
  for (const o of osm) {
    for (const name of new Set(o.holes_list.map((h) => h.course))) {
      const map = new Map(o.holes_list.filter((h) => h.course === name && h.n && h.par).map((h) => [h.n!, h.par!]));
      const both = par.flatMap((p, i) => (p !== null && map.has(i + 1) ? [{ n: i + 1, ok: map.get(i + 1) === p }] : []));
      const same = both.filter((b) => b.ok).length;
      if (both.length >= 6 && (!best || same / both.length > best.same / best.both)) best = { same, both: both.length, differ: both.filter((b) => !b.ok).map((b) => b.n) };
    }
  }
  return best;
}

export function Card({ id }: { id: string }) {
  const load = useLoad<CardDetail>(`/cards/${encodeURIComponent(id)}`);
  const [who, setWho] = useState<"men" | "women">("men");
  return (
    <Loaded load={load}>
      {({ course: c, osm }) => {
        const n = c.holes_count ?? 18;
        const par = c.has_card ? c.card.par[who].slice(0, n) : [];
        const check = compare(par, osm);
        const tees = c.has_card ? c.card.tees.map((t, i) => ({ id: String(i), name: t.name ?? `Tee ${i + 1}` })) : [];
        const rated = c.has_card ? c.card.tees.filter((t) => t.rating[who] || t.slope[who]) : [];
        return (
          <>
            <Title sub={<><a href={`#/venues/${c.wedge_id}`}>{c.club_name}</a>, {plural(n, "hole")}{c.par_total ? `, par ${c.par_total}` : ""}</>}>{c.name ?? c.club_name}</Title>
            <section className="panel">
              <div className="section-head">
                <h2>Scorecard</h2>
                {c.has_card === 1 && <div className="seg" role="group" aria-label="Whose card"><button aria-pressed={who === "men"} onClick={() => setWho("men")}>Men</button><button aria-pressed={who === "women"} onClick={() => setWho("women")}>Women</button></div>}
              </div>
              {c.has_card === 0 ? <Empty title="No scorecard">The provider doesn't have one for this course.</Empty> : (
                <>
                  {c.problems && <p className="notice notice-warn"><strong>Worth checking:</strong> {c.problems}.</p>}
                  {check && <p className={check.differ.length ? "notice notice-warn" : "notice notice-good"}>The map and the card agree on par for {check.same} of {plural(check.both, "hole")}.{check.differ.length > 0 && ` They differ on ${check.differ.join(", ")}.`}</p>}
                  <Scorecard tees={tees} unit={c.card.unit} holes={par.map((p, i) => ({ number: i + 1, par: { now: p }, tees: Object.fromEntries(c.card.tees.map((t, j) => [String(j), { length: { now: t.lengths[i] }, si: { now: c.card.si[who][i] } }])) }))} />
                  {rated.length > 0 && (
                    <dl className="details ratings">{rated.map((t, i) => <div key={i}><dt>{t.name ?? "Tee"} tees</dt><dd>{[t.rating[who] && `Course rating ${t.rating[who]!.toFixed(1)}`, t.slope[who] && `slope ${t.slope[who]}`].filter(Boolean).join(", ")}</dd></div>)}</dl>
                  )}
                </>
              )}
              <p className="muted">From golfapi.io, checked {fmtDate(c.updated_at)}. {c.greens > 0 ? `Green positions held for ${plural(c.greens, "hole")}.` : "No green positions."} For use inside Wedge only.</p>
            </section>
            {osm.map((o) => <section className="panel" key={o.id}><div className="section-head"><h2>{o.name ?? "Course map"}</h2><Tag>{plural(o.holes, "hole")} mapped</Tag></div><CourseMap course={o} /></section>)}
          </>
        );
      }}
    </Loaded>
  );
}
