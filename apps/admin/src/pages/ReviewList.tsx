import { useState } from "react";
import { useLoad, type ProposalSummary } from "../api.js";
import { Empty, fmtDate, Loaded, Tag, Title } from "../ui.js";

const STATES = [["needs_review", "To review"], ["approved", "Approved"], ["rejected", "Rejected"]] as const;

export function ReviewList() {
  const [state, setState] = useState<string>("needs_review");
  const load = useLoad<{ proposals: ProposalSummary[] }>(`/proposals?state=${state}`);
  return (
    <>
      <Title sub="Check each value against its source, then publish.">Review</Title>
      <div className="seg" role="group" aria-label="Show proposals">
        {STATES.map(([s, label]) => <button key={s} aria-pressed={state === s} onClick={() => setState(s)}>{label}</button>)}
      </div>
      <section className="panel"><h2 className="visually-hidden">{STATES.find(([s]) => s === state)![1]}</h2><Loaded load={load}>
        {({ proposals }) => proposals.length === 0
          ? <Empty title={state === "needs_review" ? "Nothing to review" : "None yet"}>{state === "needs_review" && "New proposals appear here when an import or the agent submits them."}</Empty>
          : (
            <ul className="rows">
              {proposals.map((p) => (
                <li key={p.id}>
                  <a href={`#/review/${p.id}`}>
                    <span className="row-title">{p.title}</span>
                    <span className="row-meta">
                      {p.claim_count} {p.claim_count === 1 ? "value" : "values"} from {p.source_count} {p.source_count === 1 ? "source" : "sources"}, sent by {p.created_via} on {fmtDate(p.created_at)}
                    </span>
                    {p.is_fixture === 1 && <Tag tone="warn">Fictional</Tag>}
                  </a>
                </li>
              ))}
            </ul>
          )}
      </Loaded></section>
    </>
  );
}
