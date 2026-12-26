import { useLoad } from "../api.js";
import { fmtDate, plural } from "../ui.js";

interface Month { month: number; high_c: number; low_c: number; rain_mm: number; wind_ms: number; wind_from_deg: number | null; daylight_h: number; score: number }
interface Credit { name: string; licence: string; attribution: string | null; terms_url: string | null }
interface Near { name: string; km: number; url: string | null }
interface Nearby { stay: Near[]; station: Near | null; airports: (Near & { code: string })[]; golf_shops: Near[]; driving_ranges: Near[]; indoor_golf: Near[]; attribution: Credit[] }
interface Grounds { hectares: number; source: string; drawn: number | null; outline: { coordinates: [number, number][][][] }; entrances: { latitude: number; longitude: number; by_car: boolean }[] }
interface PlaceData {
  altitude_m: number | null; relief_m: number | null; climate: { exact: boolean; best_months: number[]; best_in_words: string | null; months: Month[] } | null;
  hygiene: { name: string; rating: string; out_of: number | null; inspected_on: string | null; url: string }[]; nearby: Nearby | null; attribution: Credit[];
  grounds: Grounds | null;
  setting: { in_words: string; percent: Record<"woodland" | "open" | "farmland" | "buildings" | "sand" | "water", number>; sea_km: number | null } | null;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const lie = (m: number) => (m < 10 ? "Flat" : m < 25 ? "Gently rolling" : m < 60 ? "Hilly" : "Very hilly");

function Credits({ list }: { list: Credit[] }) {
  return <>{list.map((a) => <span key={a.name}>{a.attribution ?? a.name}, {a.terms_url ? <a href={a.terms_url} target="_blank" rel="noreferrer">{a.licence}</a> : a.licence}. </span>)}</>;
}

const LANDS = { woodland: "woodland", open: "grass and scrub", farmland: "farmland", buildings: "buildings", sand: "sand or bare ground", water: "water" } as const;
/** The two biggest shares, largest first. */
const mostly = (p: Record<keyof typeof LANDS, number>) => (Object.entries(p) as [keyof typeof LANDS, number][]).filter(([, n]) => n >= 5).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, n]) => `${n}% ${LANDS[k]}`).join(", ");
const far = (km: number) => (km < 0.3 ? "Next door" : `${km < 10 ? km : Math.round(km)} km`);
function Around({ n }: { n: Nearby }) {
  const groups: [string, (Near & { code?: string })[]][] = [["Places to stay", n.stay], ["Getting here", [...(n.station ? [n.station] : []), ...n.airports]], ["Practice", [...n.driving_ranges, ...n.indoor_golf]], ["Golf shops", n.golf_shops]];
  const shown = groups.filter(([, list]) => list.length);
  if (!shown.length) return null;
  return (
    <section className="panel">
      <div className="section-head"><h2>Nearby</h2></div>
      <ul className="ideas">{shown.map(([title, list]) => (
        <li key={title}><h3>{title}</h3><ul className="plain">{list.map((x) => (
          <li key={x.name + x.km}>{x.url ? <a href={x.url} target="_blank" rel="noreferrer">{x.name}</a> : x.name}{x.code && ` (${x.code})`} <span className="muted">{far(x.km)}</span></li>))}</ul></li>))}
      </ul>
      <p className="muted">Straight-line distances. <Credits list={n.attribution} /></p>
    </section>
  );
}

/** The course seen from above. North is up, and a degree of longitude is squeezed to its true width. */
function Outline({ g }: { g: Grounds }) {
  const all = g.outline.coordinates.flat(2), k = Math.cos((all[0]![1] * Math.PI) / 180);
  const at = ([lon, lat]: [number, number]): [number, number] => [lon * k, -lat];
  const xs = all.map((p) => at(p)[0]), ys = all.map((p) => at(p)[1]), left = Math.min(...xs), top = Math.min(...ys), wide = Math.max(...xs) - left, tall = Math.max(...ys) - top, unit = 300 / Math.max(wide, tall);
  const px = (p: [number, number]) => { const [x, y] = at(p); return [Math.round((x - left) * unit * 10) / 10 + 10, Math.round((y - top) * unit * 10) / 10 + 10] as const; };
  const gates = g.entrances.filter((e) => e.by_car);
  return (
    <svg className="outline" role="img" viewBox={`0 0 ${Math.round(wide * unit) + 20} ${Math.round(tall * unit) + 20}`}>
      <title>{`Outline of the course, north at the top${gates.length ? `, with ${plural(gates.length, "entrance")} for cars marked` : ""}`}</title>
      <path fillRule="evenodd" d={g.outline.coordinates.flat().map((ring) => `M${ring.map((p) => px(p).join(" ")).join("L")}Z`).join("")} />
      {gates.map((e) => { const [x, y] = px([e.longitude, e.latitude]); return <circle key={`${x},${y}`} cx={x} cy={y} r="6" />; })}
    </svg>
  );
}
function TheLand({ g, credits }: { g: Grounds; credits: Credit[] }) {
  const cars = g.entrances.filter((e) => e.by_car);
  return (
    <section className="panel land">
      <div className="section-head"><h2>The course from above</h2></div>
      <Outline g={g} />
      <dl className="facts">
        <div><dt>Size</dt><dd>{Math.round(g.hectares)} hectares</dd><dd className="aside">{Math.round(g.hectares * 2.471)} acres</dd></div>
        {!!cars.length && <div><dt>Entrances for cars</dt>{cars.slice(0, 4).map((e, i) => <dd key={`${e.latitude},${e.longitude}`}><a href={`https://www.google.com/maps/search/?api=1&query=${e.latitude},${e.longitude}`} target="_blank" rel="noreferrer">{`Entrance ${i + 1} on a map`}</a></dd>)}</div>}
      </dl>
      <p className="muted">{g.drawn ? `The land the course sat on in ${g.drawn}. It may have changed since.` : "The land the course sits on."}{!!cars.length && " Dots are entrances for cars."} <Credits list={credits} /></p>
    </section>
  );
}

/** The same few sentences the app can show. Built from facts, so a venue we know little about gets one line. */
export function InShort({ id }: { id: string }) {
  const d = useLoad<{ sentences: string[] }>(`/venues/${id}/about`).data;
  return d && d.sentences.length > 1 ? <p className="in-short">{d.sentences.join(" ")}</p> : null;
}

/** What a venue is usually like: the weather each month, when to go, how high it is, and the kitchen's rating. */
export function Surroundings({ id }: { id: string }) {
  const d = useLoad<PlaceData>(`/venues/${id}/place`).data;
  if (!d || (!d.climate && d.altitude_m === null && !d.setting && !d.hygiene.length && !d.nearby && !d.grounds)) return null;
  const map = d.attribution.filter((a) => a.name === d.grounds?.source);
  const credits = d.attribution.filter((a) => !map.includes(a) && !d.nearby?.attribution.some((x) => x.name === a.name));
  return (
    <>
    {d.grounds && <TheLand g={d.grounds} credits={map} />}
    {(d.climate || d.altitude_m !== null || d.setting || !!d.hygiene.length) && <section className="panel">
      <div className="section-head"><h2 id="year">Through the year</h2></div>
      <dl className="facts">
        {d.climate && <div><dt>Best months to play</dt><dd>{d.climate.best_in_words ?? "Tough all year"}</dd></div>}
        {d.altitude_m !== null && <div><dt>Above sea level</dt><dd>{d.altitude_m} m</dd></div>}
        {d.relief_m !== null && <div><dt>Ground</dt><dd>{lie(d.relief_m)}</dd></div>}
        {d.setting && <div><dt>Setting</dt><dd>{d.setting.in_words}</dd><dd className="aside">{mostly(d.setting.percent)}{d.setting.sea_km !== null && d.setting.sea_km > 2 && `, ${Math.round(d.setting.sea_km)} km from the sea`}</dd></div>}
        {d.hygiene.map((h) => <div key={h.url}><dt>Kitchen hygiene</dt><dd>{h.out_of ? `${h.rating} out of ${h.out_of}` : h.rating}</dd><dd className="aside"><a href={h.url} target="_blank" rel="noreferrer">{h.name}</a>{h.inspected_on && `, ${fmtDate(h.inspected_on)}`}</dd></div>)}
      </dl>
      {d.climate && (
        <details className="recipe"><summary>Month by month</summary>
          <div className="table-wrap" tabIndex={0} role="region" aria-labelledby="year">
            <table className="figures weather">
              <thead><tr><th scope="col">Month</th><th scope="col">Playing, out of 100</th><th scope="col">High</th><th scope="col">Low</th><th scope="col">Rain</th><th scope="col">Wind, mph</th><th scope="col">Daylight</th></tr></thead>
              <tbody>{d.climate.months.map((m) => (
                <tr key={m.month}><th scope="row">{MONTHS[m.month - 1]}</th><td><span className={`score score-${m.score >= 70 ? "green" : m.score >= 45 ? "amber" : "red"}`}>{m.score}</span></td><td>{Math.round(m.high_c)}°C</td><td>{Math.round(m.low_c)}°C</td><td>{m.rain_mm} mm</td>
                  <td>{Math.round(m.wind_ms * 2.23694)}{m.wind_from_deg !== null && ` ${POINTS[Math.round(m.wind_from_deg / 45) % 8]}`}</td><td>{m.daylight_h} hours</td></tr>
              ))}</tbody>
            </table>
          </div>
        </details>
      )}
      <p className="muted">{d.climate && (d.climate.exact ? "The weather is a long-run average for this spot, with the wind taken over about 50 km. " : "The weather is a long-run average over about 50 km, so a course by the sea can be warmer or cooler than this. ")}{d.climate && "The playing score is our own. "}{d.relief_m !== null && `The ground rises and falls about ${d.relief_m} m within half a kilometre. `}<Credits list={credits} /></p>
    </section>}
    {d.nearby && <Around n={d.nearby} />}
    </>
  );
}

interface Recall { id: string; country: string; date: string; title: string; product: string | null; hazard: string | null; remedy: string | null; units: string | null; url: string }
/** Golf products that have been recalled as unsafe. */
export function Recalls() {
  const d = useLoad<{ data: Recall[]; checked_at: string | null; attribution: Credit[] }>("/recalls").data;
  if (!d?.data.length) return null;
  return (
    <section className="panel">
      <div className="section-head"><div><h2>Safety recalls</h2><p className="muted">Golf carts and gadgets recalled in the UK and the United States. Checked every week, last on {fmtDate(d.checked_at)}.</p></div></div>
      <details className="recipe"><summary>{plural(d.data.length, "recall")}<span className="muted">Latest: {d.data[0]!.product ?? d.data[0]!.title}, {fmtDate(d.data[0]!.date)}</span></summary>
        <ul className="ideas">{d.data.map((r) => <li key={r.country + r.id}><h3><a href={r.url} target="_blank" rel="noreferrer">{r.product ?? r.title}</a></h3><p>{r.hazard ?? r.title}</p><p className="muted">{r.country === "GB" ? "UK" : "US"}, {fmtDate(r.date)}{r.units && `. ${r.units}`.replace(/^(\. About [\d,]+)$/, "$1 sold")}</p></li>)}</ul>
      </details>
      <p className="muted"><Credits list={d.attribution} /></p>
    </section>
  );
}
