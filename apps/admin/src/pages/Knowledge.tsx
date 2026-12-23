import { useState, type ReactNode } from "react";
import { useLoad, type NoteHit, type NoteShelf } from "../api.js";
import { Empty, fmtDate, Loaded, plural, Search, Tag, Title, useSettled } from "../ui.js";

const kind = (k: string) => k[0]!.toUpperCase() + k.slice(1);
const link = (id: string) => `#/knowledge/${encodeURIComponent(id)}`;

/** Everything Wedge has written down, in one search. */
export function Knowledge() {
  const [text, setText] = useState("");
  const q = useSettled(text);
  const load = useLoad<{ shelves?: NoteShelf[]; recent?: Omit<NoteHit, "passage">[]; hits?: NoteHit[]; loose?: boolean }>(q ? `/notes?q=${encodeURIComponent(q)}` : "/notes");
  const hits = load.data?.hits;
  const found = !q || load.error ? "" : !hits ? "Searching…" : hits.length === 0 ? "Nothing found" : `${hits.length === 30 ? "Top 30 matches" : plural(hits.length, "match", "matches")}${load.data?.loose ? ", with some of those words" : ""}`;
  return (
    <>
      <Title sub="Wiki pages, meeting notes and releases. Only people who sign in can see them, and only the keys you allow.">Knowledge</Title>
      <section className="panel" aria-label="Search notes">
        <Search label="Search what Wedge knows" hint="Ask it the way you'd ask a person, or type a few words." value={text} onChange={setText} found={found} />
        {(q || load.error) && <Loaded load={load}>
          {({ hits: h = [] }) => h.length === 0 ? <Empty title="No notes match">Try fewer words, or a different one.</Empty> : (
            <ul className="rows">{h.map((n) => <li key={n.id}><a href={link(n.id)}><span className="row-title">{n.title}</span><span className="row-meta"><Passage text={n.passage} /><br />{n.date ? `${fmtDate(n.date)}, ` : ""}{n.shelf_name}</span><Tag>{kind(n.kind)}</Tag></a></li>)}</ul>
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
              <ul className="rows">{recent.map((n) => <li key={n.id}><a href={link(n.id)}><span className="row-title">{n.title}</span><span className="row-meta">{fmtDate(n.date)}, {n.shelf_name}</span><Tag>{kind(n.kind)}</Tag></a></li>)}</ul>
            </section>
          </>
        )}
      </Loaded>}
    </>
  );
}

/** The server marks matched words with two control characters, so nothing in a note is ever read as HTML. */
const Passage = ({ text }: { text: string }) => <>{text.replace(/#{1,6} |\*\*/g, "").split("\u0002").map((part, i) => { const [hit, rest] = i ? part.split("\u0003") : [null, part]; return <span key={i}>{hit && <mark>{hit}</mark>}{rest}</span>; })}</>;

export function Note({ id }: { id: string }) {
  const load = useLoad<NoteHit & { body: string; updated_at: string }>(`/notes/${encodeURIComponent(id)}`);
  return (
    <Loaded load={load}>
      {(n) => (
        <>
          <Title sub={`${kind(n.kind)}${n.date ? `, ${fmtDate(n.date)}` : ""}. From ${n.shelf_name}, last updated ${fmtDate(n.updated_at)}.`}>{n.title}</Title>
          <p><a href="#/knowledge">Back to search</a>{n.url && <> <a href={n.url} target="_blank" rel="noreferrer noopener">Open the original<span className="visually-hidden"> (opens in a new tab)</span></a></>}</p>
          <article className="panel prose">{blocks(n.body)}</article>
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
