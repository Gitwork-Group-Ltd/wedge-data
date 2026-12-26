import { useState } from "react";
import { roleAtLeast } from "@hub/schema";
import { api, useFresh, useLoad, type ApiError, type Me } from "../api.js";
import { countryName, Loaded, plural, Tag, Title } from "../ui.js";

type Kind = "course" | "range" | "indoor" | "mini_golf" | "shop_or_lessons" | "other" | "unsure";
const KIND: Record<Kind, string> = { course: "Golf courses", range: "Driving ranges", indoor: "Indoor golf", mini_golf: "Mini golf", shop_or_lessons: "Shops and lessons", other: "Not places to play", unsure: "The AI isn't sure" };
type Rows = "reads" | "writes";
interface Data {
  connected: boolean; used: number; limit: number;
  database: Record<Rows, number> & { limit: Record<Rows, number>; stop: Record<Rows, number> };
  venues: { total: number; sorted: number; kinds: { kind: Kind; n: number; accepted: number; parts: number }[] };
  requests: { checked: number; matched: number }; pages: { waiting: number; done: number }; notes: { n: number; done: number }; topics: { topic: string; n: number }[];
}
interface Sorted { id: string; name: string; locality: string | null; country_code: string | null; accepted_at: string | null; part_of: string | null; part_of_name: string | null }
const num = (n: number) => n.toLocaleString("en-GB");

/** What the AI has sorted, summed up and matched, and what's waiting for a person's yes. */
export function Organised({ me }: { me: Me }) {
  const load = useLoad<Data>("/organised");
  useFresh(load);
  const pilot = useLoad<{ on: boolean; by: string | null; at: string | null; a_day: number }>("/autopilot");
  const [open, setOpen] = useState<Kind | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const accept = async (kind: Kind) => {
    setBusy(true); setMessage(null);
    try { const r = await api<{ accepted: number }>(`/organised/${kind}/accept`, { body: {} }); await load.reload(); setMessage({ tone: "good", text: `${plural(r.accepted, "venue")} accepted. The Data API now says what they are.` }); } catch (e) { setMessage({ tone: "bad", text: (e as ApiError).message }); }
    setBusy(false);
  };
  return (
    <>
      <Title sub="The AI works through new venues, notes, requests and club websites every few minutes. Nothing it says about a venue reaches the Data API until it's accepted, by a person or by autopilot.">AI layer</Title>
      <div aria-live="polite">{message && <p className={`notice notice-${message.tone}`}>{message.text}</p>}</div>
      <Loaded load={load}>{(d) => (
        <>
          {pilot.data && <section className="panel" aria-labelledby="pilot">
            <div className="section-head"><div>
              <h2 id="pilot">Autopilot is {pilot.data.on ? "on" : "off"}</h2>
              <p>{pilot.data.on ? "The hub publishes by itself:" : "Turn it on and the hub publishes by itself, instead of waiting for you to press each button:"} waiting venue lists, up to {pilot.data.a_day.toLocaleString("en-GB")} new venues a day, anything in Review that passed every check, the AI's own decisions where it's sure (up to 100 a day), what each venue is, and matched requests.</p>
              <p className="muted">It never approves a source's terms, renames or moves a live venue, or publishes something we have no right to. What the AI isn't sure of is left as it is, and nobody is asked.{pilot.data.on && pilot.data.by && ` Turned on by ${pilot.data.by}.`}</p>
            </div>{roleAtLeast(me.role, "admin") && <button className={pilot.data.on ? "" : "primary"} disabled={busy} onClick={async () => {
              setBusy(true); setMessage(null);
              try { await api("/autopilot", { body: { on: !pilot.data!.on } }); await pilot.reload(); setMessage({ tone: "good", text: pilot.data!.on ? "Autopilot is off." : "Autopilot is on. It starts within 15 minutes." }); } catch (e) { setMessage({ tone: "bad", text: (e as ApiError).message }); }
              setBusy(false);
            }}>{pilot.data.on ? "Turn off autopilot" : "Turn on autopilot"}</button>}</div>
          </section>}
          {!d.connected && <p className="notice notice-warn">No AI model is connected, so nothing is being sorted.</p>}
          <dl className="facts">
            <div><dt>Venues sorted</dt><dd>{num(d.venues.sorted)} of {num(d.venues.total)}</dd></div>
            <div><dt>Notes summed up</dt><dd>{num(d.notes.done)} of {num(d.notes.n)}</dd></div>
            <div><dt>Requests matched</dt><dd>{num(d.requests.matched)}</dd></div>
            <div><dt>Web pages read</dt><dd>{num(d.pages.done)}</dd></div>
          </dl>
          <section className="panel" aria-labelledby="kinds">
            <div className="section-head"><div><h2 id="kinds">What each venue is</h2><p className="muted">Worked out from its name and what's next door. Open a group to check it, then accept it.</p></div></div>
            {!d.venues.kinds.length ? <p className="muted">It hasn't sorted any yet. It starts by itself, about 30 venues at a time.</p> : (
              <ul className="rows">{d.venues.kinds.map((k) => (
                <li key={k.kind}><div>
                  <span className="row-title">{KIND[k.kind]}</span>
                  <span className="row-meta">{plural(k.n, "venue")}{k.parts > 0 && `, ${num(k.parts)} part of a club next door`}</span>
                  <span className="actions-inline row-end">
                    {k.accepted === k.n ? <Tag tone="good">Accepted</Tag> : null}
                    <button aria-expanded={open === k.kind} onClick={() => setOpen(open === k.kind ? null : k.kind)}>{open === k.kind ? "Close" : "Check"}<span className="visually-hidden"> {KIND[k.kind]}</span></button>
                    {k.accepted < k.n && k.kind !== "unsure" && roleAtLeast(me.role, "reviewer") && <button className="primary" disabled={busy} onClick={() => accept(k.kind)}>Accept {num(k.n - k.accepted)}<span className="visually-hidden"> as {KIND[k.kind]}</span></button>}
                  </span>
                </div>{open === k.kind && <Check kind={k.kind} me={me} changed={load.reload} />}</li>
              ))}</ul>
            )}
          </section>
          <section className="panel" aria-labelledby="topics">
            <h2 id="topics">What Wedge's notes are about</h2>
            {!d.topics.length ? <p className="muted">It hasn't summed up any notes yet.</p> : <ul className="rows">{d.topics.map((t) => <li key={t.topic}><a href={`#/knowledge/topic:${encodeURIComponent(t.topic)}`}><span className="row-title">{t.topic[0]!.toUpperCase() + t.topic.slice(1)}</span><Tag>{plural(t.n, "note")}</Tag></a></li>)}</ul>}
          </section>
          <section className="panel" aria-labelledby="allowance">
            <h2 id="allowance">Today's free allowance</h2>
            <h3 id="allow-ai">AI</h3>
            <progress max={d.limit} value={Math.min(d.used, d.limit)} aria-labelledby="allow-ai" />
            <p className="muted">{num(d.used)} of {num(d.limit)} units used. Sorting stops at two thirds, so there's always room for questions and scorecards.</p>
            {(["reads", "writes"] as const).map((k) => (
              <div key={k}><h3 id={`allow-${k}`}>Database {k}</h3><progress max={d.database.limit[k]} value={Math.min(d.database[k], d.database.limit[k])} aria-labelledby={`allow-${k}`} />
                <p className="muted">{num(d.database[k])} of {num(d.database.limit[k])} used.{d.database[k] >= d.database.stop[k] ? " The timers have stopped until midnight UTC. Everything else still works." : ` The timers stop at ${num(d.database.stop[k])}, so there's always room for people and apps.`}</p></div>
            ))}
          </section>
        </>
      )}</Loaded>
    </>
  );
}

/** Up to 50 of one kind, each of which can be put right. */
function Check({ kind, me, changed }: { kind: Kind; me: Me; changed: () => unknown }) {
  const load = useLoad<{ venues: Sorted[] }>(`/organised/${kind}`);
  const [error, setError] = useState("");
  const set = async (id: string, to: string) => { setError(""); try { await api(`/venues/${id}/kind`, { body: { kind: to } }); await Promise.all([load.reload(), changed()]); } catch (e) { setError((e as ApiError).message); } };
  return (
    <Loaded load={load}>{({ venues }) => (
      <div className="check">
        {error && <p className="field-error" role="alert">{error}</p>}
        {venues.length === 50 && <p className="muted">The first 50, with those not accepted yet at the top.</p>}
        <div role="list">{venues.map((v) => (
          <div role="listitem" key={v.id}>
            <span><a href={`#/venues/${v.id}`}>{v.name}</a><span className="muted">{[v.locality, v.country_code && countryName(v.country_code)].filter(Boolean).map((x) => `, ${x}`).join("")}{v.part_of && `. Part of ${v.part_of_name}`}</span></span>
            {roleAtLeast(me.role, "reviewer") && <select aria-label={`What ${v.name} is`} value={kind} onChange={(e) => set(v.id, e.target.value)}>{(Object.keys(KIND) as Kind[]).map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</select>}
          </div>
        ))}</div>
      </div>
    )}</Loaded>
  );
}
