import { useEffect, useState, type ReactNode } from "react";
import { roleAtLeast } from "@hub/schema";
import { api, useLoad, type ApiError, type Me, type ProposalSummary, type ReviewData, type Waiting } from "../api.js";
import { Dialog, Empty, fmtDate, Loaded, plural, Tag, Title } from "../ui.js";

const STATES = [["needs_review", "Now"], ["approved", "Approved"], ["rejected", "Rejected"]] as const;
const WHAT: Record<string, [string, string]> = { venue: ["Venue", "Venues"], course: ["Scorecard", "Scorecards"], equipment: ["Club", "Clubs to swing"] };
type Note = { tone: "good" | "bad"; text: string } | null;

export function ReviewList({ me }: { me: Me }) {
  const [state, setState] = useState<string>("needs_review");
  return (
    <>
      <Title sub="The AI sorts this. You can see what it did, and undo it.">Review</Title>
      <div className="seg" role="group" aria-label="Show">
        {STATES.map(([s, label]) => <button key={s} aria-pressed={state === s} onClick={() => setState(s)}>{label}</button>)}
      </div>
      {state === "needs_review" ? <ToDo me={me} /> : <Past key={state} state={state} />}
    </>
  );
}

function ToDo({ me }: { me: Me }) {
  const load = useLoad<ReviewData>("/review");
  const [run, setRun] = useState<{ done: number; of: number } | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState<Note>(null);
  const can = roleAtLeast(me.role, "reviewer");
  const left = load.data?.left ?? 0;
  // Each look checks a few more, so keep looking until none are left. It stops if a check gets stuck.
  const [tries, setTries] = useState(0);
  useEffect(() => { if (left && tries < 60) { setTries(tries + 1); void load.reload(); } }, [load.data]);

  /** One at a time through the usual publish step, so every server check still applies to each. */
  async function publish(ids: string[]) {
    setAsking(false); setNote(null);
    const missed: string[] = [];
    for (const [i, id] of ids.entries()) {
      setRun({ done: i, of: ids.length });
      try { await api(`/proposals/${id}/publish`, { body: { approve_all: true, warning_acks: [], note: "Passed every check. Approved together." } }); } catch (e) { missed.push((e as ApiError).message); }
    }
    await load.reload(); setRun(null);
    setNote(missed.length ? { tone: "bad", text: `${ids.length - missed.length} published. ${missed.length} not: ${missed[0]}` } : { tone: "good", text: `${ids.length} published.` });
  }
  async function handOver() {
    setBusy("pilot"); setNote(null);
    try { await api("/autopilot", { body: { on: true } }); setNote({ tone: "good", text: "The AI has taken over. It starts within 15 minutes." }); } catch (e) { setNote({ tone: "bad", text: (e as ApiError).message }); }
    await load.reload(); setBusy("");
  }
  async function agree(p: Waiting) {
    setBusy(p.id); setNote(null);
    try { const r = await api<{ published: boolean }>(`/review/${p.id}/accept`, { body: { advised_at: p.advised_at } }); setNote({ tone: "good", text: `${p.title} ${r.published ? "published" : "turned down"}.` }); }
    catch (e) { setNote({ tone: "bad", text: (e as ApiError).message }); }
    await load.reload(); setBusy("");
  }

  return (
    <>
      <div aria-live="polite">{note && <p className={`notice notice-${note.tone}`}>{note.text}</p>}</div>
      <Loaded load={load}>{(d) => d.pilot ? <Running d={d} /> : (
        <>
          <section className="panel" aria-labelledby="hand">
            <div className="section-head"><div>
              <h2 id="hand">Let the AI do all of this</h2>
              <p>It publishes what passed every check, decides the rest where it's sure, and leaves alone what it isn't. That includes the waiting venue lists{d.also.list_venues > 0 && `, ${d.also.list_venues.toLocaleString("en-GB")} new venues at up to ${d.also.a_day.toLocaleString("en-GB")} a day`}. You won't be asked again, and you can turn it off any time.</p>
            </div>{roleAtLeast(me.role, "admin") ? <button className="primary" disabled={!!busy} onClick={handOver}>{busy === "pilot" ? "Turning it on…" : "Turn on Autopilot"}</button> : <span className="muted">An admin can turn it on</span>}</div>
          </section>
          {left > 0 && <p className="muted">Checking {plural(left, "more")}…</p>}
          {!d.look.length && !d.ready.length && !left && <section className="panel"><Empty title="Nothing needs you here">Anything new is checked first. It only comes to you if it needs a decision.</Empty></section>}

          {d.look.length > 0 && (
            <section className="panel" aria-labelledby="look">
              <div className="section-head"><div><h2 id="look">{plural(d.look.length, "needs your call", "need your call")}</h2><p className="muted">The AI suggests an answer where it can. Nothing happens until you agree.</p></div></div>
              <ul className="calls">{d.look.map((p) => <Call key={p.id} p={p} can={can} busy={!!busy} doing={busy === p.id} agree={() => agree(p)} />)}</ul>
            </section>
          )}

          {d.ready.length > 0 && (
            <section className="panel" aria-labelledby="ready">
              <div className="section-head">
                <div><h2 id="ready">{plural(d.ready.length, "is ready", "are ready")}</h2><p className="muted">They passed every check: we're allowed to publish them, nothing disagrees, and nothing already live changes.</p></div>
                {can && !run && <button className="primary" onClick={() => setAsking(true)}>Publish {d.ready.length === 1 ? "it" : `all ${d.ready.length}`}</button>}
              </div>
              {run && <><label htmlFor="run">Publishing {run.done + 1} of {run.of}. Keep this page open.</label><progress id="run" value={run.done} max={run.of} /></>}
              {Object.keys(WHAT).map((t) => { const of = d.ready.filter((p) => p.root_type === t); return of.length > 0 && <Fold key={t} title={WHAT[t]![1]} says={plural(of.length, "waiting", "waiting")}><ul className="plain">{of.map((p) => <li key={p.id}><a href={`#/review/${p.id}`}>{p.title}</a> <span className="muted">{p.source}, {plural(p.n, "value")}</span></li>)}</ul></Fold>; })}
            </section>
          )}

          <Also d={d} />

          {d.kept.length > 0 && (
            <section className="panel" aria-labelledby="kept">
              <h2 id="kept">For Wedge only</h2>
              <p className="muted">There's nothing to do here. We can look at these, but their makers' terms don't let us publish them. If one gives permission, they move up by themselves.</p>
              <ul className="plain">{d.kept.map((k) => <li key={k.source + k.root_type}><strong>{k.source}</strong> <span className="muted">{k.n.toLocaleString("en-GB")} {(k.n === 1 ? WHAT[k.root_type]![0] : WHAT[k.root_type]![1]).toLowerCase()}{!k.approved && ", waiting for its source to be approved"}</span></li>)}</ul>
              {d.kept.some((k) => k.root_type === "equipment") && <p><a href="#/equipment">See them under Equipment</a></p>}
            </section>
          )}

          {asking && (
            <Dialog title={`Publish ${d.ready.length}?`} onClose={() => setAsking(false)}>
              <p>Each one is recorded as approved by you and goes live on the Data API. You can roll any of them back.</p>
              <div className="actions"><button onClick={() => setAsking(false)}>Cancel</button><button className="primary" onClick={() => publish(d.ready.map((p) => p.id))}>Publish {d.ready.length}</button></div>
            </Dialog>
          )}
        </>
      )}</Loaded>
    </>
  );
}

const HOW = (d: ReviewData["done"][number]) => (d.note ?? "").replace(/^AI suggestion accepted: /, "") || (d.state === "approved" ? "Published" : "Turned down");

/** Autopilot is on, so this is a record of what it did, not a list of jobs. */
function Running({ d }: { d: ReviewData }) {
  const doing = d.ready.length + d.left + d.look.filter((p) => !p.advised_at || (p.advice && p.advice.verdict !== "unsure")).length;
  const alone = d.look.filter((p) => p.advised_at && (!p.advice || p.advice.verdict === "unsure"));
  const n = (x: number) => x.toLocaleString("en-GB");
  return (
    <>
      <section className="panel" aria-labelledby="run-now">
        <div className="section-head"><div>
          <h2 id="run-now">The AI is handling this</h2>
          <p className="muted">{doing || d.also.list_venues ? `Still to go: ${[doing && plural(doing, "change"), d.also.list_venues && `${n(d.also.list_venues)} new venues`].filter(Boolean).join(" and ")}.` : "It's up to date."} There's nothing for you to do.</p>
        </div><a className="button" href="#/organised">Autopilot settings</a></div>
        {d.also.sources > 0 && <p><a href="#/sources">{plural(d.also.sources, "source")} still {d.also.sources === 1 ? "needs its" : "need their"} terms approved</a>. The AI can't agree to terms for Wedge.</p>}
      </section>
      <section className="panel" aria-labelledby="did">
        <h2 id="did">What it did last</h2>
        {!d.done.length ? <p className="muted">Nothing yet. It looks every 15 minutes.</p> : (
          <ul className="rows">{d.done.map((x) => <li key={x.id}><a href={`#/review/${x.id}`}><span className="row-title">{x.title}</span><span className="row-meta">{HOW(x).replace(/\.$/, "")}. {fmtDate(x.decided_at)}</span><Tag tone={x.state === "approved" ? "good" : "plain"}>{x.state === "approved" ? "Published" : "Turned down"}</Tag></a></li>)}</ul>
        )}
      </section>
      {(alone.length > 0 || d.kept.length > 0) && (
        <section className="panel" aria-labelledby="alone">
          <h2 id="alone">Left as it is</h2>
          <p className="muted">Nothing here needs you. The AI looks again when something new turns up.</p>
          {alone.length > 0 && <Fold title="It wasn't sure" says={plural(alone.length, "change")}><ul className="plain">{alone.map((p) => <li key={p.id}><a href={`#/review/${p.id}`}>{p.title}</a> <span className="muted">{p.reasons[0]?.text}</span></li>)}</ul></Fold>}
          {d.kept.map((k) => <Fold key={k.source + k.root_type} title={k.source} says={`${n(k.n)} for Wedge only`}><p>{k.approved ? "Its terms don't let us publish these. They go live by themselves if it gives permission." : "Waiting for its source to be approved."}</p></Fold>)}
        </section>
      )}
    </>
  );
}

function Call({ p, can, busy, doing, agree }: { p: Waiting; can: boolean; busy: boolean; doing: boolean; agree: () => void }) {
  const a = p.advice, does = a?.verdict === "publish" || a?.verdict === "reject";
  return (
    <li>
      <h3>{p.title}</h3>
      <ul className="why">{p.reasons.map((r) => <li key={r.text}>{r.text}</li>)}</ul>
      {a && (
        <div className="advice">
          <p><Tag tone={a.verdict === "publish" ? "good" : a.verdict === "reject" ? "bad" : "plain"}>{a.verdict === "publish" ? "AI says publish" : a.verdict === "reject" ? "AI says turn down" : "AI isn't sure"}</Tag></p>
          {a.picks.length > 0 && <p><strong>{a.picks.join(". ")}</strong></p>}
          {a.why && <p>{a.why}</p>}
        </div>
      )}
      {!p.advised_at && <p className="muted">The AI hasn't looked at this yet. It does within a few minutes.</p>}
      <p className="actions-inline">
        {can && does && <button disabled={busy} onClick={agree}>{doing ? "Doing it…" : a.verdict === "publish" ? "Agree and publish" : "Agree and turn down"}<span className="visually-hidden">: {p.title}</span></button>}
        <a className="button" href={`#/review/${p.id}`}>{can ? "Decide myself" : "Open"}<span className="visually-hidden">: {p.title}</span></a>
      </p>
    </li>
  );
}

/** Everything else that waits for a person, so there's one place to look. */
function Also({ d: { also } }: { d: ReviewData }) {
  const n = (x: number) => x.toLocaleString("en-GB");
  const rows = ([
    [also.lists, "#/sources", `${plural(also.lists, "venue list")} to publish`, `${n(also.list_venues)} new venues`],
    [also.sources, "#/sources", `${plural(also.sources, "source")} to approve`, "Nothing comes in from a source until its terms are approved"],
    [also.requests, "#/requests", `${plural(also.requests, "course request")} matched by the AI`, "Accept them together"],
    [also.kinds, "#/organised", `${plural(also.kinds, "venue")} sorted by the AI`, "Courses, ranges, shops and so on. Accept them by group"],
  ] as [number, string, string, string][]).filter(([x]) => x > 0);
  if (!rows.length) return null;
  return (
    <section className="panel" aria-labelledby="also">
      <div className="section-head"><div><h2 id="also">Also waiting</h2><p className="muted">Autopilot does all of this except approving sources.</p></div></div>
      <ul className="rows">{rows.map(([, href, title, says]) => <li key={title}><a href={href}><span className="row-title">{title}</span><span className="row-meta">{says}</span></a></li>)}</ul>
    </section>
  );
}

const Fold = ({ title, says, children }: { title: string; says: string; children: ReactNode }) => <details className="recipe"><summary>{title}<span className="muted">{says}</span></summary><div>{children}</div></details>;

function Past({ state }: { state: string }) {
  const load = useLoad<{ proposals: ProposalSummary[] }>(`/proposals?state=${state}`);
  return (
    <section className="panel"><h2 className="visually-hidden">{state === "approved" ? "Approved" : "Rejected"}</h2>
      <Loaded load={load}>{({ proposals }) => proposals.length === 0 ? <Empty title="None yet" /> : (
        <ul className="rows">{proposals.map((p) => (
          <li key={p.id}><a href={`#/review/${p.id}`}>
            <span className="row-title">{p.title}</span>
            <span className="row-meta">{plural(p.claim_count, "value")}, {p.decided_by === "autopilot" ? "by autopilot" : `by ${p.decided_by}`} on {fmtDate(p.decided_at)}</span>
            {p.is_fixture === 1 && <Tag tone="warn">Fictional</Tag>}
          </a></li>
        ))}</ul>
      )}</Loaded>
    </section>
  );
}
