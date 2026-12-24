import { useId, useRef, useState, type KeyboardEvent } from "react";
import { fv, roleAtLeast, type CourseSnapshot, type Issue } from "@hub/schema";
import { api, useLoad, type ApiError, type Claim, type Me, type ProposalDetail, type SecondOpinion } from "../api.js";
import { Dialog, fmtDate, fmtValue, Loaded, Tag, Title } from "../ui.js";
import { CATEGORY, SpecTable, type SpecRow } from "./SpecTable.js";
import { Scorecard, type CardHole, type Cell } from "./Scorecard.js";

const FIELD: Record<string, string> = {
  name: "Name", holes_count: "Holes", par_total: "Par", length_total: "Length", slope_rating: "Slope rating", course_rating: "Course rating", par: "Par",
  loft_deg: "Loft (°)", lie_deg: "Lie (°)", length_in: "Length (in)", bounce_deg: "Bounce (°)", offset_mm: "Offset (mm)", head_volume_cc: "Head volume (cc)", head_weight_g: "Head weight (g)", set_makeup: "Set make-up",
  stroke_index: "Stroke index", length: "Length", country_code: "Country", locality: "Town", region: "Region", postcode: "Postcode", website: "Website", holes_total: "Holes", opened_year: "Opened", designer: "Designed by", driving_range: "Driving range",
};
const fieldName = (f: string) => FIELD[f] ?? f.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
/** Categories are stored as codes such as "fairway_wood". Show the words. */
const shown = (c: Claim, v: Claim["value"]) => (c.field === "category" ? CATEGORY[String(v)] ?? String(v) : fmtValue(v, v === c.value ? c.unit : c.current?.unit));
const slot = (c: Claim) => `${c.entity_id}:${c.field}`;
function groupBy(claims: Claim[]) {
  const m = new Map<string, Claim[]>();
  for (const c of claims) m.set(slot(c), [...(m.get(slot(c)) ?? []), c]);
  return m;
}
const isHole = (c: Claim) => c.entity_type === "hole" || c.entity_type === "hole_tee";

/** Swap tee keys such as "white-men" for the tee's name, in labels a person reads. */
function withTeeNames(d: ProposalDetail): ProposalDetail {
  const names = new Map(buildCard(d).tees.map((t) => [t.id, t.name]));
  const clash = new Set([...names.values()].filter((n, i, all) => all.indexOf(n) !== i));
  const label = (key: string) => { const n = names.get(key); return n && n !== key && !clash.has(n) ? `${n} tees` : key; };
  return { ...d, claims: d.claims.map((c) => ({ ...c, label: c.entity_type === "tee_set" ? label(c.label) : c.label.replace(/, (.+)$/, (_, k: string) => `, ${label(k)}`) })) };
}

/** Published specs with this proposal's values laid over them. */
function buildSpecs(d: ProposalDetail): SpecRow[] {
  const rows = new Map<string, SpecRow>();
  const row = (key: string) => rows.get(key) ?? rows.set(key, { key, values: {} }).get(key)!;
  if (d.base?.kind === "equipment") for (const v of d.base.variants) for (const [f, x] of Object.entries(v.fields)) row(v.key).values[f] = { now: x.value };
  for (const c of d.claims) if (c.entity_type === "equipment_variant" && c.status !== "rejected") row(c.label).values[c.field] = { now: c.value, was: c.current?.value ?? null, conflict: c.conflict };
  return [...rows.values()].sort((a, b) => a.key.localeCompare(b.key, "en", { numeric: true }));
}

/** Published card with this proposal's values laid over it. */
function buildCard(d: ProposalDetail) {
  const base = d.base?.kind === "course" ? (d.base as CourseSnapshot) : null;
  const tees = new Map<string, string>(base?.tee_sets.map((t) => [t.key, String(fv(t.fields, "name") ?? t.key)]));
  const holes = new Map<number, CardHole>();
  const hole = (n: number) => holes.get(n) ?? holes.set(n, { number: n, tees: {} }).get(n)!;
  for (const h of base?.holes ?? []) {
    const row = hole(h.number);
    row.par = { now: fv(h.fields, "par") };
    for (const t of h.tees) {
      const key = base!.tee_sets.find((x) => x.id === t.tee_set_id)?.key ?? t.tee_set_id;
      row.tees[key] = { si: { now: fv(t.fields, "stroke_index") }, length: { now: fv(t.fields, "length") } };
    }
  }
  for (const c of d.claims) {
    if (c.status === "rejected") continue;
    if (c.entity_type === "tee_set") tees.set(c.label, c.field === "name" ? String(c.value) : tees.get(c.label) ?? c.label);
    const m = /^Hole (\d+)(?:, (.+))?$/.exec(c.label);
    if (!m) continue;
    const row = hole(Number(m[1]));
    const cell: Cell = { now: c.value, was: c.current?.value ?? null, conflict: c.conflict };
    if (!m[2]) row.par = cell;
    else {
      if (!tees.has(m[2])) tees.set(m[2], m[2]);
      row.tees[m[2]] = { ...row.tees[m[2]], [c.field === "stroke_index" ? "si" : "length"]: cell };
    }
  }
  return { holes: [...holes.values()].sort((a, b) => a.number - b.number), tees: [...tees].map(([id, name]) => ({ id, name })) };
}

export function Review({ id, me }: { id: string; me: Me }) {
  const load = useLoad<ProposalDetail>(`/proposals/${id}`);
  const [dialog, setDialog] = useState<"publish" | "reject" | null>(null);
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function decide(steps: [Claim, "approve" | "reject", string?][]) {
    setBusy(true);
    setMessage(null);
    let result: { tone: "good" | "bad"; text: string };
    try {
      for (const [c, decision, reason] of steps) await api(`/proposals/${id}/claims/${c.id}/decision`, { body: { decision, reason } });
      const [c, decision] = steps[steps.length - 1]!;
      result = { tone: "good", text: `${c.label}, ${fieldName(c.field).toLowerCase()} ${decision === "approve" ? "approved" : "rejected"}: ${fmtValue(c.value, c.unit)}` };
    } catch (e) {
      result = { tone: "bad", text: (e as ApiError).message };
    }
    await load.reload();
    // Announce only once the page is ready, or a quick next key press would be lost.
    setBusy(false);
    setMessage(result);
  }

  return (
    <Loaded load={load}>
      {(raw) => {
        const card = buildCard(raw);
        const d = withTeeNames(raw);
        const open = d.proposal.state === "needs_review";
        const can = open && roleAtLeast(me.role, "reviewer");
        const conflicts = [...groupBy(d.claims.filter((c) => c.conflict && c.status !== "rejected")).values()];
        const settled = d.claims.filter((c) => !conflicts.some((g) => g.includes(c)));
        const specs = buildSpecs(d);
        const options = settled.filter((c) => c.entity_type === "equipment_variant").sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true }));
        const main = settled.filter((c) => !isHole(c) && c.entity_type !== "equipment_variant");
        const holes = settled.filter(isHole);
        const errors = d.issues.filter((i) => i.severity === "error");
        const blockedSources = [...new Set(d.claims.filter((c) => c.status !== "rejected" && !c.source.publishable).map((c) => c.source.name))];
        const kept = blockedSources.length > 0 && d.claims.every((c) => c.status === "rejected" || !c.source.publishable);
        const accepted = d.claims.filter((c) => c.status !== "rejected").length;
        const stop = conflicts.length > 0 ? `Choose a value for ${conflicts.length === 1 ? "the conflict" : `${conflicts.length} conflicts`} first.`
          : errors.length > 0 ? "Fix or reject the values with errors first."
          : blockedSources.length > 0 ? `${blockedSources.join(", ")} can't be published. Reject its values first.`
          : accepted === 0 ? "Every value is rejected. Reject the proposal instead." : null;
        return (
          <>
            <Title sub={`${d.venue?.name ? `${d.venue.name}. ` : ""}${d.proposal.created_via === "agent" ? "Read by the AI agent" : `Sent by ${d.proposal.created_via}`} on ${fmtDate(d.proposal.created_at)}. ${d.base_version ? `Changes version ${d.base_version}.` : "Not published before."}`}>
              {d.proposal.title}
            </Title>
            {d.proposal.is_fixture === 1 && <p><Tag tone="warn">Fictional test data</Tag></p>}
            {!open && <p className="notice">{d.proposal.state === "approved" ? "Approved" : "Rejected"} by {d.proposal.decided_by} on {fmtDate(d.proposal.decided_at)}{d.proposal.decision_note && `. ${d.proposal.decision_note}`}</p>}
            <div aria-live="polite">{message && <p className={`notice notice-${message.tone}`}>{message.text}</p>}</div>

            <Issues issues={d.issues} />

            {conflicts.length > 0 && (
              <section className="panel" aria-labelledby="conflicts">
                <h2 id="conflicts" className="list-head">Sources disagree</h2>
                {conflicts.map((g) => <Conflict key={slot(g[0]!)} group={g} can={can} busy={busy} onChoose={(c) => decide([...g.filter((x) => x !== c).map((x) => [x, "reject", "Another value was chosen"] as [Claim, "reject", string]), [c, "approve"]])} />)}
              </section>
            )}

            {main.length > 0 && (
              <section className="panel" aria-labelledby="values">
                <h2 id="values" className="list-head">{d.proposal.root_type === "venue" ? "Venue" : d.proposal.root_type === "equipment" ? "Model" : "Course and tees"}</h2>
                <Claims claims={main} can={can} busy={busy} decide={decide} label={d.proposal.root_type === "equipment" ? "Model values" : "Course and tee values"} />
              </section>
            )}

            {card.holes.length > 0 && (
              <section className="panel" aria-labelledby="card">
                <h2 id="card">Scorecard</h2>
                <p className="muted">How the card will read once published. Changes show the old value struck through.</p>
                <Scorecard {...card} />
                {holes.length > 0 && (
                  <details>
                    <summary>Check hole values one by one ({holes.length})</summary>
                    <Claims claims={holes} can={can} busy={busy} decide={decide} label="Hole values" />
                  </details>
                )}
              </section>
            )}

            {open && d.proposal.root_type === "course" && <Second id={id} key={accepted} />}

            {d.proposal.root_type === "equipment" && (
              <section className="panel" aria-labelledby="specs">
                <h2 id="specs">Specification</h2>
                <p className="muted">How the specs will read once published. Changes show the old value struck through.</p>
                <SpecTable rows={specs} />
                {options.length > 0 && (
                  <details>
                    <summary>Check spec values one by one ({options.length})</summary>
                    <Claims claims={options} can={can} busy={busy} decide={decide} label="Specification values" />
                  </details>
                )}
              </section>
            )}

            {can && kept && (
              <div className="bar">
                <p>For Wedge only. {blockedSources.join(" and ")} can't be published, so there's nothing to decide.</p>
                <button onClick={() => setDialog("reject")}>Remove</button>
              </div>
            )}
            {can && !kept && (
              <div className="bar">
                <p>{stop ?? `${accepted} ${accepted === 1 ? "value is" : "values are"} ready to publish.`}</p>
                <button onClick={() => setDialog("reject")}>Reject all</button>
                <button className="primary" disabled={!!stop || busy} onClick={() => setDialog("publish")}>Publish…</button>
              </div>
            )}
            {open && !can && <p className="notice">You can view this proposal. Only reviewers and admins can approve it.</p>}

            {dialog === "publish" && <Publish d={d} count={accepted} onClose={() => setDialog(null)} onDone={async (v) => { setDialog(null); await load.reload(); setMessage({ tone: "good", text: `Published as version ${v}. The API now serves these values.` }); scrollTo(0, 0); }} />}
            {dialog === "reject" && <Reject id={id} onClose={() => setDialog(null)} onDone={async () => { setDialog(null); await load.reload(); setMessage({ tone: "good", text: "Proposal rejected. Nothing was published." }); scrollTo(0, 0); }} />}
          </>
        );
      }}
    </Loaded>
  );
}

/** The paid provider's card for the same club, as a check. The club's own card is often the newer one. */
function Second({ id }: { id: string }) {
  const { data: o } = useLoad<SecondOpinion>(`/proposals/${id}/check`);
  if (!o) return null;
  const sent = o.golfers > 0 && <p>{o.golfers === 1 ? "One golfer has" : `${o.golfers.toLocaleString("en-GB")} different golfers have`} sent this same card.</p>;
  if (o.verdict === "none") return sent ? <section className="panel" aria-labelledby="second"><h2 id="second">Who sent it</h2>{sent}</section> : null;
  const parts = ([["Pars", o.pars], ["Stroke indexes", o.stroke_indexes], ["Lengths", o.lengths]] as const).filter(([, t]) => t.of > 0);
  return (
    <section className="panel" aria-labelledby="second">
      <div className="section-head"><h2 id="second">Checked against golfapi.io</h2><Tag tone={o.verdict === "agrees" ? "good" : "warn"}>{o.verdict === "agrees" ? "Agrees" : "Differs"}</Tag></div>
      {sent}
      <dl className="facts">{parts.map(([label, t]) => <div key={label}><dt>{label}</dt><dd>{t.same} of {t.of} the same</dd></div>)}</dl>
      {o.differences.length > 0 && <details><summary>Show {o.differences.length === 1 ? "the difference" : `${o.differences.length} differences`}</summary><ul>{o.differences.map((x) => <li key={x}>{x}</li>)}</ul></details>}
      <p className="muted">{o.course ? `Their course: ${o.course}. ` : ""}A difference isn't always a mistake here: clubs change their cards, and theirs may be old.</p>
    </section>
  );
}

function Issues({ issues }: { issues: Issue[] }) {
  if (issues.length === 0) return null;
  const errors = issues.filter((i) => i.severity === "error");
  return (
    <section className={`notice notice-${errors.length ? "bad" : "warn"}`} aria-labelledby="checks">
      <h2 id="checks">{errors.length ? `${errors.length} ${errors.length === 1 ? "error blocks" : "errors block"} publishing` : `${issues.length} ${issues.length === 1 ? "check needs" : "checks need"} a reason before publishing`}</h2>
      <ul>{issues.map((i) => <li key={i.code + i.path}><strong>{i.severity === "error" ? "Error" : "Warning"}:</strong> {i.message}</li>)}</ul>
    </section>
  );
}

function SourceLine({ c }: { c: Claim }) {
  return (
    <>
      {c.record.url && /^https?:/.test(c.record.url) ? <a href={c.record.url} target="_blank" rel="noreferrer noopener">{c.source.name}<span className="visually-hidden"> (opens in a new tab)</span></a> : c.source.name}
      <span className="muted"> {fmtDate(c.observed_at)}, {c.source.licence}</span>
      {c.evidence && <q className="evidence">{c.evidence}</q>}
      {!c.source.publishable && <> <Tag tone="bad">Can't be published</Tag></>}
    </>
  );
}

function Conflict({ group, can, busy, onChoose }: { group: Claim[]; can: boolean; busy: boolean; onChoose: (c: Claim) => void }) {
  const first = group[0]!;
  const title = `${first.label}: ${fieldName(first.field).toLowerCase()}`;
  return (
    <article className="conflict">
      <h3>{title}</h3>
      <div className="options">
        <div className="option"><p className="opt-label">Published now</p><p className="opt-value">{fmtValue(first.current?.value, first.current?.unit)}</p>{first.current && <p className="muted">{first.current.source_name}</p>}</div>
        {group.map((c) => (
          <div className="option" key={c.id}>
            <p className="opt-label">Proposed</p>
            <p className="opt-value">{fmtValue(c.value, c.unit)}</p>
            <p><SourceLine c={c} /></p>
            {can && <button disabled={busy || !c.source.publishable} onClick={() => onChoose(c)}>Use {fmtValue(c.value, c.unit)}<span className="visually-hidden"> for {title}</span></button>}
          </div>
        ))}
      </div>
    </article>
  );
}

function Claims({ claims, can, busy, decide, label }: { claims: Claim[]; can: boolean; busy: boolean; decide: (s: [Claim, "approve" | "reject"][]) => void; label: string }) {
  const body = useRef<HTMLTableSectionElement>(null);
  const hint = useId();
  // Shortcuts only act on a focused row, so they can't clash with typing or a screen reader's own keys.
  function onKey(e: KeyboardEvent<HTMLTableRowElement>, c: Claim, i: number) {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    const rows = body.current!.rows;
    if (e.key === "j" || e.key === "ArrowDown") { e.preventDefault(); rows[Math.min(i + 1, rows.length - 1)]?.focus(); }
    else if (e.key === "k" || e.key === "ArrowUp") { e.preventDefault(); rows[Math.max(i - 1, 0)]?.focus(); }
    else if (can && !busy && e.key === "a" && c.status !== "approved" && c.source.publishable) decide([[c, "approve"]]);
    else if (can && !busy && e.key === "x" && c.status !== "rejected") decide([[c, "reject"]]);
  }
  return (
    <div className="table-wrap">
      {can && <p id={hint} className="muted keys">With a row focused: <kbd>J</kbd> and <kbd>K</kbd> move, <kbd>A</kbd> approves, <kbd>X</kbd> rejects.</p>}
      <table className="stack claims" aria-label={label} aria-describedby={can ? hint : undefined}>
        <thead><tr><th scope="col">Value</th><th scope="col">Published now</th><th scope="col">Proposed</th><th scope="col">Source</th><th scope="col">Decision</th></tr></thead>
        <tbody ref={body}>
          {claims.map((c, i) => (
            <tr key={c.id} tabIndex={0} onKeyDown={(e) => onKey(e, c, i)} className={c.status === "rejected" ? "is-rejected" : undefined}>
              <th scope="row">{c.label}: {fieldName(c.field).toLowerCase()}</th>
              <td data-label="Published now">{c.current ? shown(c, c.current.value) : <span className="muted">Not set</span>}</td>
              <td data-label="Proposed">
                <strong>{shown(c, c.value)}</strong>
                {c.current && c.current.value === c.value && (c.current.unit ?? null) === c.unit && <span className="muted"> No change</span>}
                {c.other_proposals.map((o) => <p key={o.proposal_id} className="muted">Another proposal says <a href={`#/review/${o.proposal_id}`}>{fmtValue(o.value, o.unit)}</a></p>)}
              </td>
              <td data-label="Source"><SourceLine c={c} /></td>
              <td data-label="Decision">
                {can ? (
                  <span className="pair" role="group" aria-label={`Decision for ${c.label} ${fieldName(c.field).toLowerCase()}`}>
                    <button aria-pressed={c.status === "approved"} disabled={busy || !c.source.publishable} onClick={() => c.status !== "approved" && decide([[c, "approve"]])}>Approve</button>
                    <button aria-pressed={c.status === "rejected"} disabled={busy} onClick={() => c.status !== "rejected" && decide([[c, "reject"]])}>Reject</button>
                  </span>
                ) : <Tag tone={c.status === "approved" ? "good" : c.status === "rejected" ? "bad" : "plain"}>{c.status}</Tag>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Publish({ d, count, onClose, onDone }: { d: ProposalDetail; count: number; onClose: () => void; onDone: (version: number) => void }) {
  const warnings = d.issues.filter((i) => i.severity === "warning");
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const undecided = d.claims.filter((c) => c.status === "pending").length;
  return (
    <Dialog title={`Publish ${count} ${count === 1 ? "value" : "values"}?`} onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          const r = await api(`/proposals/${d.proposal.id}/publish`, { body: { approve_all: true, note: note.trim() || undefined, warning_acks: warnings.map((w) => ({ code: w.code, path: w.path, reason: reasons[w.code + w.path] ?? "" })) } });
          onDone(r.version);
        } catch (x) { setError((x as ApiError).message); setBusy(false); }
      }}>
        <p>{undecided > 0 ? `This approves the ${undecided} ${undecided === 1 ? "value" : "values"} you haven't decided on and serves` : "This serves"} them through the API as version {d.base_version + 1}. You can roll back later.</p>
        {warnings.map((w) => (
          <label key={w.code + w.path}>Why is this OK? {w.message}
            <textarea required minLength={3} maxLength={500} rows={2} value={reasons[w.code + w.path] ?? ""} onChange={(e) => setReasons({ ...reasons, [w.code + w.path]: e.target.value })} />
          </label>
        ))}
        <label>Note (optional)<textarea maxLength={500} rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? "Publishing…" : "Publish"}</button></div>
      </form>
    </Dialog>
  );
}

function Reject({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title="Reject the whole proposal?" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try { await api(`/proposals/${id}/reject`, { body: { note } }); onDone(); }
        catch (x) { setError((x as ApiError).message); setBusy(false); }
      }}>
        <label>Reason<textarea required minLength={3} maxLength={500} rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>Cancel</button><button className="danger" disabled={busy}>{busy ? "Rejecting…" : "Reject proposal"}</button></div>
      </form>
    </Dialog>
  );
}
