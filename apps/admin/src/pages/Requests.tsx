import { useRef, useState } from "react";
import { roleAtLeast } from "@hub/schema";
import { api, useLoad, type ApiError, type Me } from "../api.js";
import { countryName, Empty, ErrorBox, fmtDate, plural, Search, Tag, Title, useSettled } from "../ui.js";

type Found = "held" | "maybe" | "provider" | "none" | "new";
interface Data {
  requests: { id: string; name: string; country_code: string | null; count: number; last_at: string | null; found: Found | null; venue_id: string | null; venue_name: string | null; can_accept: boolean; ai_venue_id: string | null; ai_venue_name: string | null }[];
  total: number; page: number; counts: { found: Found; n: number; asks: number }[]; countries: { code: string; n: number }[]; suggestions: number;
}
const FOUND: Record<Found, { tag: string; tone: "good" | "warn" | "plain" | "bad"; filter: string }> = {
  held: { tag: "We have it", tone: "good", filter: "We have it" },
  provider: { tag: "Provider has it", tone: "plain", filter: "Provider has it, not loaded" },
  maybe: { tag: "Might have it", tone: "warn", filter: "Might have it" },
  none: { tag: "Not found", tone: "bad", filter: "Not found" },
  new: { tag: "Not checked yet", tone: "plain", filter: "Not checked yet" },
};

/** What people ask for in the Wedge app, and whether we already have it. */
export function Requests({ me }: { me: Me }) {
  const [text, setText] = useState("");
  const [country, setCountry] = useState("");
  const [found, setFound] = useState("");
  const [page, setPage] = useState(1);
  const q = useSettled(text);
  const load = useLoad<Data>(`/requests?q=${encodeURIComponent(q)}&country=${country}&found=${found}&page=${page}`);
  const last = useRef<Data | null>(null);
  if (load.data) last.current = load.data;
  const d = load.data ?? last.current;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const decides = roleAtLeast(me.role, "reviewer");
  async function run(path: string, body: object, done: (r: { accepted?: number }) => string) {
    setBusy(true);
    setMessage(null);
    try { const r = await api<{ accepted?: number }>(path, { body }); await load.reload(); setMessage({ tone: "good", text: done(r) }); } catch (e) { setMessage({ tone: "bad", text: (e as ApiError).message }); }
    setBusy(false);
  }
  const pages = d ? Math.max(1, Math.ceil(d.total / 50)) : 1;
  const n = (f: Found) => d?.counts.find((c) => c.found === f)?.n ?? 0;
  return (
    <>
      <Title sub="Courses people asked for in the Wedge app, most wanted first.">Requests</Title>
      <div aria-live="polite">{message && <p className={`notice notice-${message.tone}`}>{message.text}</p>}</div>
      {d && d.suggestions > 0 && (
        <section className="panel" aria-labelledby="ai">
          <div className="section-head">
            <div><h2 id="ai">The AI has sorted {plural(d.suggestions, "request")}</h2><p className="muted">Each one matches a venue we hold. It was only shown our own list, and nothing changes until you say so.</p></div>
            <div className="head-actions">
              <button onClick={() => { setFound("ai"); setPage(1); }}>Look through them</button>
              {decides && <button className="primary" disabled={busy} onClick={() => run("/requests/accept-suggestions", {}, (r) => `${plural(r.accepted ?? 0, "request")} matched.`)}>Accept all {d.suggestions.toLocaleString("en-GB")}</button>}
            </div>
          </div>
        </section>
      )}
      {d && (
        <dl className="facts">
          <div><dt>We have it</dt><dd>{n("held").toLocaleString("en-GB")}</dd></div>
          <div><dt>Provider has it</dt><dd>{n("provider").toLocaleString("en-GB")}</dd></div>
          <div><dt>Might have it</dt><dd>{n("maybe").toLocaleString("en-GB")}</dd></div>
          <div><dt>Not found</dt><dd>{n("none").toLocaleString("en-GB")}</dd></div>
        </dl>
      )}
      <section className="panel" aria-label="Requests">
        <Search label="Find a request" hint="Any part of the name, in any order." value={text} onChange={(v) => { setText(v); setPage(1); }} found={!d ? "Loading…" : d.total ? plural(d.total, "request") : ""}>
          <label className="finder-side">Do we have it?
            <select value={found} onChange={(e) => { setFound(e.target.value); setPage(1); }}>
              <option value="">All requests</option>
              <option value="ai">Sorted by the AI, not accepted yet</option>
              {(Object.keys(FOUND) as Found[]).map((f) => <option key={f} value={f}>{FOUND[f].filter}</option>)}
            </select>
          </label>
          {d && d.countries.length > 1 && (
            <label className="finder-side">Country
              <select value={country} onChange={(e) => { setCountry(e.target.value); setPage(1); }}>
                <option value="">All countries</option>
                {d.countries.map((c) => <option key={c.code} value={c.code}>{countryName(c.code)} ({c.n.toLocaleString("en-GB")})</option>)}
              </select>
            </label>
          )}
        </Search>
        {load.error ? <ErrorBox error={load.error} retry={load.reload} /> : !d ? null : d.total === 0
          ? (q || country || found ? <Empty title="No matches">Try fewer words, or show all requests.</Empty> : <Empty title="No requests yet"><a href="#/connect">Connect the Wedge app or Foundry</a> and what people ask for appears here.</Empty>)
          : (
            <ul className="rows">
              {d.requests.map((r) => {
                const f = r.found ?? "new", link = r.venue_name && (f === "held" || f === "maybe");
                const pick = r.ai_venue_name ? { id: r.ai_venue_id!, name: r.ai_venue_name } : r.can_accept ? { id: r.venue_id!, name: r.venue_name! } : null;
                const body = (
                  <>
                    <span className="row-title">{r.name}</span>
                    <span className="row-meta">{[r.country_code ? countryName(r.country_code) : "Country not given", `asked for ${r.count === 1 ? "once" : plural(r.count, "time")}`, r.last_at && `last on ${fmtDate(r.last_at)}`].filter(Boolean).join(", ")}{link && `. ${f === "held" ? "Held as" : r.ai_venue_name ? "The AI says it's" : "Closest is"} ${r.ai_venue_name ?? r.venue_name}`}</span>
                    <Tag tone={FOUND[f].tone}>{FOUND[f].tag}</Tag>
                  </>
                );
                return <li key={r.id}>{link ? <a href={`#/venues/${r.ai_venue_name ? r.ai_venue_id : r.venue_id}`}>{body}</a> : <div>{body}</div>}
                  {decides && f === "maybe" && (
                    <div className="row-decide">
                      {pick && <button className="link" disabled={busy} onClick={() => run(`/requests/${r.id}/decide`, { venue_id: pick.id }, () => `${r.name} is ${pick.name}.`)}>Yes, that's it<span className="visually-hidden">: {r.name} is {pick.name}</span></button>}
                      <button className="link" disabled={busy} onClick={() => run(`/requests/${r.id}/decide`, {}, () => `${r.name} is marked as not found.`)}>We don't have it<span className="visually-hidden">: {r.name}</span></button>
                    </div>
                  )}
                </li>;
              })}
            </ul>
          )}
        {d && pages > 1 && (
          <nav className="pager" aria-label="Pages">
            <button disabled={page === 1} onClick={() => { setPage(page - 1); scrollTo(0, 0); }}>Previous</button>
            <span>Page {d.page} of {pages.toLocaleString("en-GB")}</span>
            <button disabled={page >= pages} onClick={() => { setPage(page + 1); scrollTo(0, 0); }}>Next</button>
          </nav>
        )}
      </section>
    </>
  );
}
