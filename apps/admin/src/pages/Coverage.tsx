import { useState } from "react";
import { useLoad } from "../api.js";
import { Standing, type StandingData } from "./Standing.js";
import { countryName, Empty, fmtDate, fmtTime, Loaded, StatCard, Tag, Title } from "../ui.js";

interface Against { clubs: number; matched: number; cards: number; own_cards: number; green_clubs: number; mapped: number }
interface Row extends Against { code: string; venues: number; holes: number; websites: number; history: number }
interface Data extends StandingData { at: string; countries: Row[]; maps: number; open_cards: number; days: (Against & { day: string })[] }

const n = (x: number) => x.toLocaleString("en-GB");
const FIRST = 25;
/** We could do without the provider somewhere once we have this much of everything it gives us there. */
const READY = 0.95;
const HALF = 0.5;

const PARTS = [
  { label: "Clubs", ours: "matched", theirs: "clubs" },
  { label: "Scorecards", ours: "own_cards", theirs: "cards" },
  { label: "Green positions", ours: "mapped", theirs: "green_clubs" },
] as const;
const share = (r: Against, p: (typeof PARTS)[number]) => (r[p.theirs] ? Math.min(1, r[p.ours] / r[p.theirs]) : null);
/** Rounded down, so 100% always means all of it. */
const pct = (x: number | null) => (x === null ? <span className="muted">None</span> : `${Math.floor(x * 100)}%`);

function verdict(r: Against): { label: string; tone: "good" | "warn" | "plain" } {
  const s = PARTS.map((p) => share(r, p)).filter((x) => x !== null);
  if (s.every((x) => x >= READY)) return { label: "Ready to leave", tone: "good" };
  return s.every((x) => x >= HALF) ? { label: "Getting there", tone: "warn" } : { label: "Still needed", tone: "plain" };
}

/** Our own data against golfapi.io's, so it's clear when we can stop paying for it. */
export function Coverage() {
  const load = useLoad<Data>("/coverage");
  const [all, setAll] = useState(false);
  return (
    <>
      <Title sub="Our own data against golfapi.io, and when we can stop needing it.">Coverage</Title>
      <Loaded load={load}>
        {(d) => {
          const sum = (k: Exclude<keyof Row, "code">) => d.countries.reduce((t, c) => t + c[k], 0);
          const total: Against = { clubs: sum("clubs"), matched: sum("matched"), cards: sum("cards"), own_cards: sum("own_cards"), green_clubs: sum("green_clubs"), mapped: sum("mapped") };
          const behind = PARTS.filter((p) => total[p.theirs]).sort((a, b) => share(total, a)! - share(total, b)!)[0];
          const used = d.countries.filter((c) => c.clubs);
          const ready = used.filter((c) => verdict(c).label === "Ready to leave");
          const rows = all ? d.countries : d.countries.slice(0, FIRST);
          const start = d.days.length > 1 ? d.days[0]! : null;
          return (
            <>
              <Standing d={d} />
              {total.clubs > 0 && behind && (
                <section className="panel" aria-labelledby="leave">
                  <div className="section-head"><div>
                    <h2 id="leave">{ready.length === used.length ? "We can leave golfapi.io" : `Ready to leave in ${ready.length} of ${used.length} countries`}</h2>
                    <p className="muted">A country is ready when we have at least {READY * 100}% of everything golfapi.io gives us there.{ready.length < used.length && ` ${behind.label} are the furthest behind.`}</p>
                  </div></div>
                  <ul className="meters">
                    {PARTS.map((p) => {
                      const x = share(total, p);
                      const then = start && share(start, p);
                      return (
                        <li key={p.label}>
                          <span id={`m-${p.ours}`}>{p.label}</span>
                          <progress max={1} value={x ?? 0} aria-labelledby={`m-${p.ours}`} aria-describedby={`f-${p.ours}`} />
                          <span id={`f-${p.ours}`}><strong>{pct(x)}</strong> <span className="muted">{n(Math.min(total[p.ours], total[p.theirs]))} of {n(total[p.theirs])}{x !== null && start && then !== null && `, was ${Math.floor(then * 100)}% on ${fmtDate(start.day)}`}</span></span>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
              <ul className="stats">
                <StatCard icon="map" label="Our own venues" value={sum("venues")} caption={`In ${d.countries.filter((c) => c.venues).length} countries. ${n(sum("websites"))} with a website`} href="#/courses" />
                <StatCard icon="golf-hole" label="Our own scorecards" value={sum("own_cards")} caption="Read from club websites, or sent in, and approved" href="#/courses" />
                <StatCard icon="document" label="Open scorecards" value={d.open_cards} caption="Free, from yardage-hub. United States only so far" href="#/courses" />
                <StatCard icon="globe" label="Course maps" value={d.maps} caption="From OpenStreetMap" href="#/courses" />
                <StatCard icon="golf-hole" label="Holes known" value={sum("holes")} caption={`${n(sum("history"))} with a designer or opening year`} href="#/sources" />
              </ul>
              <section className="panel" aria-labelledby="by-country">
                <div className="section-head"><div>
                  <h2 id="by-country">By country</h2>
                  <p className="muted">{total.clubs > 0 && "The share of golfapi.io's data that we also have from somewhere else. "}Counted {fmtTime(d.at)}, and again each hour.</p>
                </div></div>
                {d.countries.length === 0 ? <Empty title="Nothing to count yet">Upload a venue file on the Sources page to start.</Empty> : (
                  <div className="table-wrap" tabIndex={0} role="region" aria-label="Figures for each country">
                    <table className="stack figures">
                      <thead><tr><th scope="col">Country</th><th scope="col">Our venues</th>{total.clubs > 0 && <>{PARTS.map((p) => <th scope="col" key={p.label}>{p.label}</th>)}<th scope="col">golfapi.io</th></>}</tr></thead>
                      <tbody>
                        {rows.map((c) => {
                          const v = verdict(c);
                          return (
                            <tr key={c.code}>
                              <th scope="row">{countryName(c.code)}</th>
                              <td data-label="Our venues">{n(c.venues)}</td>
                              {total.clubs > 0 && (c.clubs
                                ? <>{PARTS.map((p) => <td key={p.label} data-label={p.label}>{pct(share(c, p))}</td>)}<td data-label="golfapi.io"><Tag tone={v.tone}>{v.label}</Tag></td></>
                                : <td colSpan={4} data-label="golfapi.io"><span className="muted">Not loaded yet</span></td>)}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {!all && d.countries.length > FIRST && <p><button onClick={() => setAll(true)}>Show all {d.countries.length} countries</button></p>}
              </section>
            </>
          );
        }}
      </Loaded>
    </>
  );
}
