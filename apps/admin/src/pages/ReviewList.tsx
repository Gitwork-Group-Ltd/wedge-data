import { useState } from "react";
import { roleAtLeast } from "@hub/schema";
import { api, useLoad, type ApiError, type Me, type ProposalSummary, type SecondOpinion } from "../api.js";
import { Dialog, Empty, fmtDate, Loaded, Tag, Title } from "../ui.js";

const STATES = [["needs_review", "To review"], ["approved", "Approved"], ["rejected", "Rejected"]] as const;
type Run = { doing: string; done: number; of: number };
const AT_ONCE = 4;

export function ReviewList({ me }: { me: Me }) {
  const [state, setState] = useState<string>("needs_review");
  const load = useLoad<{ proposals: ProposalSummary[] }>(`/proposals?state=${state}`);
  const [checks, setChecks] = useState<Record<string, SecondOpinion>>({});
  const [run, setRun] = useState<Run | null>(null);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<{ tone: "good" | "bad"; text: string } | null>(null);

  async function check(cards: ProposalSummary[]) {
    setNote(null);
    const found: Record<string, SecondOpinion> = {};
    let done = 0, failed = 0;
    setRun({ doing: "Checking", done, of: cards.length });
    const queue = [...cards];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        try { found[p.id] = await api<SecondOpinion>(`/proposals/${p.id}/check`); } catch { failed++; }
        setRun({ doing: "Checking", done: ++done, of: cards.length });
      }
    }));
    setChecks(found);
    setRun(null);
    const n = Object.values(found).filter((o) => o.ready).length;
    setNote({ tone: failed ? "bad" : "good", text: `${n} of ${cards.length} ${cards.length === 1 ? "scorecard agrees" : "scorecards agree"} with golfapi.io and ${n === 1 ? "has" : "have"} nothing left to decide.${failed ? ` ${failed} couldn't be checked. Try again.` : ""}` });
  }

  /** The same publish step as one at a time, so every server check still applies to each. */
  async function publish(ids: string[]) {
    setAsking(false);
    setNote(null);
    let done = 0;
    const missed: string[] = [];
    for (const id of ids) {
      setRun({ doing: "Publishing", done, of: ids.length });
      try { await api(`/proposals/${id}/publish`, { body: { approve_all: true, warning_acks: [], note: "Agreed with a second card. Approved together." } }); } catch (e) { missed.push((e as ApiError).message); }
      done++;
    }
    await load.reload();
    setRun(null);
    setNote(missed.length ? { tone: "bad", text: `${ids.length - missed.length} published. ${missed.length} not: ${missed[0]}` } : { tone: "good", text: `${ids.length} ${ids.length === 1 ? "scorecard" : "scorecards"} published.` });
  }

  return (
    <>
      <Title sub="Check each value against its source, then publish.">Review</Title>
      <div className="seg" role="group" aria-label="Show proposals">
        {STATES.map(([s, label]) => <button key={s} aria-pressed={state === s} onClick={() => { setState(s); setNote(null); }}>{label}</button>)}
      </div>
      <div aria-live="polite">{note && <p className={`notice notice-${note.tone}`}>{note.text}</p>}</div>
      <section className="panel"><h2 className="visually-hidden">{STATES.find(([s]) => s === state)![1]}</h2><Loaded load={load}>
        {({ proposals }) => {
          const cards = state === "needs_review" ? proposals.filter((p) => p.root_type === "course") : [];
          const ready = cards.filter((p) => checks[p.id]?.ready).map((p) => p.id);
          return proposals.length === 0
            ? <Empty title={state === "needs_review" ? "Nothing to review" : "None yet"}>{state === "needs_review" && "New proposals appear here when an import or the agent submits them."}</Empty>
            : (
              <>
                {cards.length > 0 && (run
                  ? <><label htmlFor="run">{run.doing} {run.done} of {run.of}. Keep this page open.</label><progress id="run" value={run.done} max={run.of} /></>
                  : (
                    <div className="actions">
                      <button onClick={() => check(cards)}>Check scorecards against golfapi.io</button>
                      {ready.length > 0 && roleAtLeast(me.role, "reviewer") && <button className="primary" onClick={() => setAsking(true)}>Publish the {ready.length} that {ready.length === 1 ? "agrees" : "agree"}…</button>}
                    </div>
                  ))}
                <ul className="rows">
                  {proposals.map((p) => {
                    const o = state === "needs_review" ? checks[p.id] : undefined;
                    return (
                      <li key={p.id}>
                        <a href={`#/review/${p.id}`}>
                          <span className="row-title">{p.title}</span>
                          <span className="row-meta">
                            {p.claim_count} {p.claim_count === 1 ? "value" : "values"} from {p.source_count} {p.source_count === 1 ? "source" : "sources"}, sent by {p.created_via} on {fmtDate(p.created_at)}
                          </span>
                          {o && (o.verdict === "none" ? <Tag tone="plain">Nothing to compare</Tag> : <Tag tone={o.ready ? "good" : "warn"}>{o.ready ? "Agrees" : o.verdict === "agrees" ? "Agrees, needs a look" : "Differs"}</Tag>)}
                          {p.is_fixture === 1 && <Tag tone="warn">Fictional</Tag>}
                        </a>
                      </li>
                    );
                  })}
                </ul>
                {asking && (
                  <Dialog title={`Publish ${ready.length} ${ready.length === 1 ? "scorecard" : "scorecards"}?`} onClose={() => setAsking(false)}>
                    <p>Every par matches golfapi.io, and at least 90% of stroke indexes and lengths do. Each one is recorded as approved by you, and goes live on the Data API.</p>
                    <div className="actions"><button onClick={() => setAsking(false)}>Cancel</button><button className="primary" onClick={() => publish(ready)}>Publish {ready.length}</button></div>
                  </Dialog>
                )}
              </>
            );
        }}
      </Loaded></section>
    </>
  );
}
