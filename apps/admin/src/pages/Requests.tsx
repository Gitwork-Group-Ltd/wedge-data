import { useRef, useState } from "react";
import { useLoad } from "../api.js";
import { countryName, Empty, ErrorBox, fmtDate, plural, Search, Tag, Title, useSettled } from "../ui.js";

type Found = "held" | "maybe" | "provider" | "none" | "new";
interface Data {
  requests: { id: string; name: string; country_code: string | null; count: number; last_at: string | null; found: Found | null; venue_id: string | null; venue_name: string | null }[];
  total: number; page: number; counts: { found: Found; n: number; asks: number }[]; countries: { code: string; n: number }[];
}
const FOUND: Record<Found, { tag: string; tone: "good" | "warn" | "plain" | "bad"; filter: string }> = {
  held: { tag: "We have it", tone: "good", filter: "We have it" },
  provider: { tag: "Provider has it", tone: "plain", filter: "Provider has it, not loaded" },
  maybe: { tag: "Might have it", tone: "warn", filter: "Might have it" },
  none: { tag: "Not found", tone: "bad", filter: "Not found" },
  new: { tag: "Not checked yet", tone: "plain", filter: "Not checked yet" },
};

/** What people ask for in the Wedge app, and whether we already have it. */
export function Requests() {
  const [text, setText] = useState("");
  const [country, setCountry] = useState("");
  const [found, setFound] = useState("");
  const [page, setPage] = useState(1);
  const q = useSettled(text);
  const load = useLoad<Data>(`/requests?q=${encodeURIComponent(q)}&country=${country}&found=${found}&page=${page}`);
  const last = useRef<Data | null>(null);
  if (load.data) last.current = load.data;
  const d = load.data ?? last.current;
  const pages = d ? Math.max(1, Math.ceil(d.total / 50)) : 1;
  const n = (f: Found) => d?.counts.find((c) => c.found === f)?.n ?? 0;
  return (
    <>
      <Title sub="Courses people asked for in the Wedge app, most wanted first.">Requests</Title>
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
                const body = (
                  <>
                    <span className="row-title">{r.name}</span>
                    <span className="row-meta">{[r.country_code ? countryName(r.country_code) : "Country not given", `asked for ${r.count === 1 ? "once" : plural(r.count, "time")}`, r.last_at && `last on ${fmtDate(r.last_at)}`].filter(Boolean).join(", ")}{link && `. ${f === "maybe" ? "Closest is" : "Held as"} ${r.venue_name}`}</span>
                    <Tag tone={FOUND[f].tone}>{FOUND[f].tag}</Tag>
                  </>
                );
                return <li key={r.id}>{link ? <a href={`#/venues/${r.venue_id}`}>{body}</a> : <div>{body}</div>}</li>;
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
