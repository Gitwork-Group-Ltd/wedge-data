import { useState, type ReactNode } from "react";
import { roleAtLeast } from "@hub/schema";
import { api, useLoad, type ApiError, type Me, type EquipmentSummary, type NoteHit, type NoteShelf, type Places } from "../api.js";
import { countryName, Dialog, Empty, fmtDate, Loaded, plural, Search, Tag, Title, useSettled } from "../ui.js";

const KIND: Record<string, string> = { doc: "Document", pdf: "PDF", item: "Article" };
const kind = (k: string) => KIND[k] ?? k[0]!.toUpperCase() + k.slice(1);
const link = (id: string) => `#/knowledge/${encodeURIComponent(id)}`;

/** Everything Wedge has written down, in one search. */
export function Knowledge() {
  const [text, setText] = useState("");
  const q = useSettled(text);
  const load = useLoad<{ shelves?: NoteShelf[]; recent?: Omit<NoteHit, "passage">[]; hits?: NoteHit[]; loose?: boolean }>(q ? `/notes?q=${encodeURIComponent(q)}` : "/notes");
  // The golf data is searched at the same time, so there's one place to look.
  const golf = useLoad<Places | null>(q ? `/places?q=${encodeURIComponent(q)}` : "");
  const gear = useLoad<{ equipment: EquipmentSummary[] } | null>(q ? `/equipment?q=${encodeURIComponent(q)}` : "");
  const venues = q && golf.data && !golf.data.suggested ? golf.data : null;
  const models = q ? (gear.data?.equipment ?? []) : [];
  const hits = load.data?.hits;
  const found = !q || load.error ? "" : !hits ? "Searching…" : [venues?.total && plural(venues.total, "venue"), models.length && plural(models.length, "club model"), hits.length && `${hits.length === 30 ? "top 30 notes" : plural(hits.length, "note")}${load.data?.loose ? " with some of those words" : ""}`].filter(Boolean).join(", ").replace(/^t/, "T") || "Nothing found";
  return (
    <>
      <Title sub="Wiki pages, meeting notes and releases. Only people who sign in and keys you allow can see them. Searches clubs, courses and equipment too.">Knowledge</Title>
      <section className="panel" aria-label="Search">
        <Search label="Search what Wedge knows" hint="Ask it the way you'd ask a person, or type a few words." value={text} onChange={setText} found={found} />
        {(q || load.error) && <Loaded load={load}>
          {({ hits: h = [] }) => h.length === 0 && !venues?.total && !models.length ? <Empty title="Nothing matches">Try fewer words, or a different one.</Empty> : (
            <ul className="rows">
              {venues?.places.slice(0, 3).map((p) => <li key={p.id}><a href={`#/venues/${p.id}`}><span className="row-title">{p.name ?? "Unnamed venue"}</span><span className="row-meta">{[p.locality, p.country_code && countryName(p.country_code)].filter(Boolean).join(", ")}{p.cards > 0 && `. ${plural(p.cards, "scorecard")}`}</span><Tag tone="good">Venue</Tag></a></li>)}
              {(venues?.total ?? 0) > 3 && <li><a href="#/courses"><span className="row-title">{plural(venues!.total - 3, "more venue")}</span><span className="row-meta">Search under Courses to see them all</span></a></li>}
              {models.slice(0, 3).map((m) => <li key={m.id}><a href={`#/equipment/${m.id}`}><span className="row-title">{m.name ? [m.brand, m.name].filter(Boolean).join(" ") : m.natural_key.split("|").filter(Boolean).join(" ")}</span><span className="row-meta">{m.model_year ?? "Year not known"}</span><Tag>Equipment</Tag></a></li>)}
              {h.map((n) => <li key={n.id}><a href={link(n.id)}><span className="row-title">{n.title}</span><span className="row-meta"><Passage text={n.passage} /><br />{n.date ? `${fmtDate(n.date)}, ` : ""}{n.shelf_name}</span><Tag>{kind(n.kind)}</Tag></a></li>)}
            </ul>
          )}
        </Loaded>}
      </section>
      {!q && !load.error && <Loaded load={load}>
        {({ shelves = [], recent = [] }) => shelves.length === 0 ? <div className="panel"><Empty title="Nothing here yet">Notes arrive from other platforms. An admin sets that up under Connect.</Empty></div> : (
          <>
            <section className="panel" aria-labelledby="shelves">
              <h2 id="shelves">Where they come from</h2>
              <ul className="rows">{shelves.map((s) => <li key={s.id}><div><span className="row-title">{s.name}</span><span className="row-meta">{s.about ? `${s.about} ` : ""}Last updated {fmtDate(s.synced_at)}.</span><Tag>{plural(s.notes, "note")}</Tag></div></li>)}</ul>
            </section>
            <section className="panel" aria-labelledby="recent">
              <h2 id="recent">Most recent</h2>
              <ul className="rows">{recent.map((n) => <li key={n.id}><a href={link(n.id)}><span className="row-title">{n.title}</span><span className="row-meta">{n.summary && <>{n.summary}<br /></>}{fmtDate(n.date)}, {n.shelf_name}</span><Tag>{kind(n.kind)}</Tag></a></li>)}</ul>
            </section>
          </>
        )}
      </Loaded>}
    </>
  );
}

/** Notes the AI filed under one topic. */
export function Topic({ topic }: { topic: string }) {
  const load = useLoad<{ hits: NoteHit[] }>(`/notes?topic=${encodeURIComponent(topic)}`);
  return (
    <>
      <Title sub="Filed here by the AI, newest first.">{topic[0]!.toUpperCase() + topic.slice(1)}</Title>
      <p><a href="#/organised">Back to the AI layer</a></p>
      <Loaded load={load}>{({ hits }) => <section className="panel" aria-label="Notes">{!hits.length ? <Empty title="No notes on this" /> : <ul className="rows">{hits.map((n) => <li key={n.id}><a href={link(n.id)}><span className="row-title">{n.title}</span><span className="row-meta">{n.summary && <>{n.summary}<br /></>}{n.date ? `${fmtDate(n.date)}, ` : ""}{n.shelf_name}</span><Tag>{kind(n.kind)}</Tag></a></li>)}</ul>}</section>}</Loaded>
    </>
  );
}

/** The server marks matched words with two control characters, so nothing in a note is ever read as HTML. */
const Passage = ({ text }: { text: string }) => <>{text.replace(/#{1,6} |\*\*/g, "").split("\u0002").map((part, i) => { const [hit, rest] = i ? part.split("\u0003") : [null, part]; return <span key={i}>{hit && <mark>{hit}</mark>}{rest}</span>; })}</>;

export function Note({ id, me }: { id: string; me: Me }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useLoad<NoteHit & { body: string; updated_at: string }>(`/notes/${encodeURIComponent(id)}`);
  return (
    <Loaded load={load}>
      {(n) => (
        <>
          <Title sub={`${kind(n.kind)}${n.date ? `, ${fmtDate(n.date)}` : ""}. From ${n.shelf_name}, last updated ${fmtDate(n.updated_at)}.`}>{n.title}</Title>
          <p><a href="#/knowledge">Back to search</a>{n.url && <> <a href={n.url} target="_blank" rel="noreferrer noopener">Open the original<span className="visually-hidden"> (opens in a new tab)</span></a></>}</p>
          {n.summary && <section className="panel" aria-labelledby="gist"><h2 id="gist">In short</h2><p>{n.summary}</p><p className="muted">Written by the AI from the note below.</p></section>}
          <article className="panel prose">{blocks(n.body)}</article>
          {roleAtLeast(me.role, "admin") && <p><button onClick={() => { setError(""); setAsking(true); }}>Remove this note</button></p>}
          {asking && (
            <Dialog title="Remove this note?" onClose={() => setAsking(false)}>
              <p>It goes from the hub, and won't come back the next time {n.shelf_name} sends its notes. The original isn't touched.</p>
              {error && <p className="field-error" role="alert">{error}</p>}
              <div className="actions"><button onClick={() => setAsking(false)}>Keep it</button><button className="primary" disabled={busy} onClick={async () => {
                setBusy(true);
                try { await api(`/notes/${encodeURIComponent(id)}/keep-out`, { body: {} }); location.hash = "#/knowledge"; } catch (e) { setError((e as ApiError).message); setBusy(false); }
              }}>{busy ? "Removing…" : "Remove it"}</button></div>
            </Dialog>
          )}
        </>
      )}
    </Loaded>
  );
}

/** Just enough Markdown to read comfortably: headings, lists and paragraphs, always as plain text. */
function blocks(body: string) {
  const clean = (s: string) => s.replace(/\*\*|__|`/g, "").replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, "$1 ($2)");
  return body.split(/\n\s*\n/).flatMap((b, i) => {
    const out: ReactNode[] = [];
    let list: string[] = [], para: string[] = [];
    const flush = (k: string) => { if (list.length) out.push(<ul key={`l${i}${k}`}>{list.map((x, j) => <li key={j}>{x}</li>)}</ul>); if (para.length) out.push(<p key={`p${i}${k}`}>{para.join("\n")}</p>); list = []; para = []; };
    b.split("\n").forEach((l, j) => {
      const h = /^(#{1,6})\s+(.*)/.exec(l), li = /^\s*(?:[-*•]|\d+[.)])\s+(.*)/.exec(l);
      if (h) { flush(`${j}`); out.push(h[1]!.length < 3 ? <h2 key={`h${i}${j}`}>{clean(h[2]!)}</h2> : <h3 key={`h${i}${j}`}>{clean(h[2]!)}</h3>); }
      else if (li) { if (para.length) flush(`${j}`); list.push(clean(li[1]!)); }
      else if (l.trim()) { if (list.length) flush(`${j}`); para.push(clean(l)); }
    });
    flush("end");
    return out;
  });
}
