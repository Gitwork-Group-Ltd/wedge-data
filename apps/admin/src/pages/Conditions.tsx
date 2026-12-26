import { type ApiError, useLoad } from "../api.js";
import { fmtTime } from "../ui.js";

interface Hour { time: string; temp_c: number | null; wind_ms: number | null; gust_ms: number | null; wind_from_deg: number | null; rain_mm: number | null; rain_chance: number | null; warnings: string[]; carry_percent: number | null }
interface Alert { kind: string; level: string; title: string; area: string | null; from: string | null; until: string | null; url: string }
interface Forecast { forecast_from: string; alerts: Alert[] | null; daylight: { sunrise: string; sunset: string }[]; best_time: { from: string; to: string } | null; ground: { last_24h_mm: number; last_7d_mm: number; gauge_km: number } | null; hours: Hour[]; attribution: { name: string; licence: string; attribution: string | null; terms_url: string | null }[] }

const POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const point = (deg: number | null) => (deg === null ? "" : ` ${POINTS[Math.round(deg / 45) % 8]}`);
const mph = (ms: number | null) => (ms === null ? "–" : Math.round(ms * 2.23694));
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const rain = (h: Hour) => (h.rain_mm !== null ? `${h.rain_mm} mm` : h.rain_chance !== null ? `${h.rain_chance}% chance` : "–");
const carry = (p: number | null) => (p === null ? "–" : p === 0 ? "Normal" : `${p > 0 ? "+" : "−"}${Math.abs(p)}%`);

/** The next twelve hours' weather, and the best time in the next two days, at a venue. Nothing shows until someone approves the forecast's terms. */
export function Conditions({ id }: { id: string }) {
  const load = useLoad<Forecast>(`/venues/${id}/conditions`);
  const e = load.error as ApiError | null;
  if (e && e.status === 404) return null;
  const d = load.data;
  return (
    <section className="panel">
      <div className="section-head"><h2 id="weather">Weather</h2></div>
      {e ? <p className="muted">{e.message}</p> : !d ? <p className="loading" role="status">Getting the forecast…</p> : (
        <>
          {!!d.alerts?.length && <div className="notice notice-warn"><h3>Warnings nearby</h3><ul>{d.alerts.map((a) => (
            <li key={a.title + a.area}><a href={a.url} target="_blank" rel="noreferrer">{a.title}</a>{a.area && `, ${a.area}`}{a.until ? `. Until ${fmtTime(a.until)}` : a.from && `. Updated ${fmtTime(a.from)}`}</li>))}</ul></div>}
          <dl className="facts">
            <div><dt>Best time to play</dt><dd>{d.best_time ? `${fmtTime(d.best_time.from)} to ${clock(d.best_time.to)}` : "None in the next two days"}</dd></div>
            {d.daylight[0] && <div><dt>Daylight</dt><dd>{clock(d.daylight[0].sunrise)} to {clock(d.daylight[0].sunset)}</dd></div>}
            {d.ground && <div><dt>Rain this past week</dt><dd>{d.ground.last_7d_mm} mm</dd></div>}
          </dl>
          <div className="table-wrap" tabIndex={0} role="region" aria-labelledby="weather">
            <table className="figures weather">
              <thead><tr><th scope="col">Time</th><th scope="col">Temp</th><th scope="col">Wind, mph</th><th scope="col">Rain</th><th scope="col">Carry</th><th scope="col">Watch for</th></tr></thead>
              <tbody>{d.hours.slice(0, 12).map((h) => (
                <tr key={h.time}><th scope="row">{fmtTime(h.time)}</th><td>{h.temp_c === null ? "–" : `${Math.round(h.temp_c)}°C`}</td><td>{mph(h.wind_ms)}{point(h.wind_from_deg)}{h.gust_ms !== null && `, gusts ${mph(h.gust_ms)}`}</td><td>{rain(h)}</td><td>{carry(h.carry_percent)}</td><td>{h.warnings.join(", ") || "–"}</td></tr>
              ))}</tbody>
            </table>
          </div>
          <p className="muted">Times are in your own time zone. Wind is where it blows from. Carry compares a full shot with one at sea level on a 20°C day, and is a rule of thumb. Forecast from {fmtTime(d.forecast_from)}. {d.attribution.map((a) => <span key={a.name}>{a.terms_url ? <a href={a.terms_url} target="_blank" rel="noreferrer noopener">{a.attribution ?? a.name}<span className="visually-hidden"> (opens in a new tab)</span></a> : a.attribution ?? a.name} ({a.licence}). </span>)}</p>
        </>
      )}
    </section>
  );
}
