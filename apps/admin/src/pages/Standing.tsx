import { fmtDate, Tag, WedgeMark } from "../ui.js";

export interface Side { venues: number; average: number; green: number; amber: number; red: number; parts: Record<string, number> }
export interface StandingData { standing: { ours: Side & { own: number }; paid: Side | null }; parts: { key: string; label: string; weight: number }[]; progress: { day: string; ours: number; paid: number | null; own: number; average: number }[] }
const n = (x: number) => x.toLocaleString("en-GB");

function Bands({ s, label }: { s: Side; label: string }) {
  const all = Math.max(1, s.venues), a = (s.green / all) * 100, b = (s.amber / all) * 100;
  return (
    <>
      <svg className="split-bar" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label={`${label}: ${n(s.green)} green, ${n(s.amber)} amber, ${n(s.red)} red`}>
        <rect className="fill-green" width={a} height="10" /><rect className="fill-amber" x={a} width={b} height="10" /><rect className="fill-red" x={a + b} width={Math.max(0, 100 - a - b)} height="10" />
      </svg>
      <p className="muted">{n(s.green)} green, {n(s.amber)} amber, {n(s.red)} red. {s.average}% complete on average.</p>
    </>
  );
}

/** What we pay for next to what we have ourselves, part by part, so it's plain where we've overtaken. */
export function Standing({ d, link = false }: { d: StandingData; link?: boolean }) {
  const { ours, paid } = d.standing;
  const rows = [{ key: "venues", label: "Golf venues", o: ours.venues, p: paid?.venues ?? 0 }, ...d.parts.map((x) => ({ key: x.key, label: x.label, o: ours.parts[x.key] ?? 0, p: paid?.parts[x.key] ?? 0 }))];
  const ahead = rows.filter((r) => r.o > r.p).length;
  const start = d.progress.length > 1 ? d.progress[0]! : null;
  return (
    <section className="panel" aria-labelledby="standing">
      <div className="section-head"><div>
        <h2 id="standing">{paid ? `Wedge Data is ahead on ${ahead} of ${rows.length}` : "Wedge Data"}</h2>
        <p className="muted">{paid ? "What we pay golfapi.io for, next to what we have from free sources or Wedge itself. How many golf venues have each thing." : "How many golf venues have each thing."}</p>
      </div>{link && <a className="button" href="#/coverage">See by country</a>}</div>
      <div className="versus">
        <div><h3><WedgeMark /> Wedge Data</h3><strong>{n(ours.venues)}</strong> venues<Bands s={ours} label="Wedge Data" /><p>{n(ours.own)} need nothing from golfapi.io.{start && ` It was ${n(start.own)} on ${fmtDate(start.day)}.`}</p></div>
        {paid && <div><h3>golfapi.io, paid</h3><strong>{n(paid.venues)}</strong> venues<Bands s={paid} label="golfapi.io" /><p className="muted">Only the clubs loaded into this hub so far.</p></div>}
      </div>
      {paid && <ul className="legend"><li><svg viewBox="0 0 12 12" aria-hidden="true"><rect className="bar-ours" width="12" height="12" rx="2" /></svg>Wedge Data</li><li><svg viewBox="0 0 12 12" aria-hidden="true"><rect className="bar-paid" width="12" height="12" rx="2" /></svg>golfapi.io</li></ul>}
      <ul className="race">{rows.map((r) => {
        const most = Math.max(1, r.o, r.p);
        const bar = (v: number, cls: string) => <svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><rect className={cls} width={(v / most) * 100} height="10" /></svg>;
        return (
          <li key={r.key}>
            <span>{r.label}</span>
            <dl><div><dt>{bar(r.o, "bar-ours")}<span className="visually-hidden">Wedge Data</span></dt><dd>{n(r.o)}</dd></div>{paid && <div><dt>{bar(r.p, "bar-paid")}<span className="visually-hidden">golfapi.io</span></dt><dd>{n(r.p)}</dd></div>}</dl>
            <span>{paid && (r.o > r.p ? <Tag tone="good">Wedge ahead</Tag> : r.p > r.o ? <Tag>{n(r.p - r.o)} to go</Tag> : <Tag>Level</Tag>)}</span>
          </li>
        );
      })}</ul>
    </section>
  );
}
