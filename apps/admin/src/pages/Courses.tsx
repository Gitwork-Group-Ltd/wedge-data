import { useEffect, useState } from "react";
import { fv, roleAtLeast, type CourseSnapshot } from "@hub/schema";
import { api, useLoad, type ApiError, type CourseDetail, type CourseSummary, type Me } from "../api.js";
import { Dialog, Empty, fmtDate, fmtTime, fmtValue, Initials, Loaded, Tag, Title } from "../ui.js";
import { Scorecard } from "./Scorecard.js";

export function Courses() {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(t);
  }, [text]);
  const load = useLoad<{ courses: CourseSummary[] }>(`/courses?q=${encodeURIComponent(q)}`);
  return (
    <>
      <Title sub="Every course the hub knows about, and which version is live.">Courses</Title>
      <section className="panel">
      <div className="section-head"><label className="search">Search by course or venue<input type="search" value={text} onChange={(e) => setText(e.target.value)} /></label></div>
      <Loaded load={load}>
        {({ courses }) => courses.length === 0
          ? <Empty title={q ? "No matches" : "No courses yet"}>{q ? "Try part of the name." : "Courses appear once a proposal is submitted."}</Empty>
          : (
            <ul className="rows">
              {courses.map((c) => {
                const body = (
                  <>
                    <Initials name={c.name ?? "Course"} />
                    <span className="row-title">{c.name ?? "Unnamed course"}</span>
                    <span className="row-meta">{[c.venue_name, c.country_code, c.holes_count && `${c.holes_count} holes`, c.par_total && `par ${c.par_total}`].filter(Boolean).join(", ")}</span>
                    {c.version ? <Tag tone="good">Version {c.version}</Tag> : <Tag>Not published</Tag>}
                  </>
                );
                return <li key={c.id}>{c.version ? <a href={`#/courses/${c.id}`}>{body}</a> : <div>{body}</div>}</li>;
              })}
            </ul>
          )}
      </Loaded>
      </section>
    </>
  );
}

export function Course({ id, me }: { id: string; me: Me }) {
  const load = useLoad<CourseDetail>(`/courses/${id}`);
  return (
    <Loaded load={load}>
      {(d) => {
        const { current, history } = d;
        const s = current!.snapshot as CourseSnapshot;
        return (
          <>
            <Title sub={`Version ${current!.version}, published ${fmtDate(history[0]?.published_at)}`}>{String(fv(s.fields, "name") ?? "Unnamed course")}</Title>
            <dl className="facts">
              <div><dt>Holes</dt><dd>{fmtValue(fv(s.fields, "holes_count"))}</dd></div>
              <div><dt>Par</dt><dd>{fmtValue(fv(s.fields, "par_total"))}</dd></div>
              {s.tee_sets.map((t) => (
                <div key={t.id}><dt>{String(fv(t.fields, "name") ?? t.key)} tees</dt><dd>{fmtValue(fv(t.fields, "length_total"), t.fields.length_total?.unit)}</dd></div>
              ))}
            </dl>
            <section className="panel"><div className="section-head"><h2>Scorecard</h2></div>
            <Scorecard tees={s.tee_sets.map((t) => ({ id: t.id, name: String(fv(t.fields, "name") ?? t.key) }))}
              holes={s.holes.map((h) => ({
                number: h.number, par: { now: fv(h.fields, "par") },
                tees: Object.fromEntries(h.tees.map((t) => [t.tee_set_id, { si: { now: fv(t.fields, "stroke_index") }, length: { now: fv(t.fields, "length") } }])),
              }))} /></section>
            <History path={`/courses/${id}`} detail={d} me={me} reload={load.reload} />
          </>
        );
      }}
    </Loaded>
  );
}

/** Past versions of anything published, with restore. Shared by courses and equipment. */
export function History({ path, detail: { current, history }, me, reload }: { path: string; detail: CourseDetail; me: Me; reload: () => Promise<void> }) {
  const [target, setTarget] = useState<CourseDetail["history"][number] | null>(null);
  const [done, setDone] = useState("");
  return (
    <section className="panel">
      <div className="section-head"><h2>History</h2></div>
      <p role="status" className={done ? "notice notice-good" : "visually-hidden"}>{done}</p>
      <ol className="history">
        {history.map((v) => (
          <li key={v.id}>
            <div>
              <strong>Version {v.version}</strong>{" "}
              {v.id === current!.publication_id && <Tag tone="good">Live</Tag>}{v.rollback_of && <Tag>Rollback</Tag>}
              <p className="muted">{v.published_by}, {fmtTime(v.published_at)}{v.note && `. ${v.note}`}</p>
            </div>
            {v.id !== current!.publication_id && roleAtLeast(me.role, "reviewer") && <button onClick={() => { setDone(""); setTarget(v); }}>Restore version {v.version}</button>}
          </li>
        ))}
      </ol>
      {target && <Restore path={path} v={target} onClose={() => setTarget(null)} onDone={async (n) => { setTarget(null); await reload(); setDone(`Version ${target.version} restored as version ${n}.`); }} />}
    </section>
  );
}

function Restore({ path, v, onClose, onDone }: { path: string; v: { id: string; version: number }; onClose: () => void; onDone: (n: number) => void }) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={`Restore version ${v.version}?`} onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try { onDone((await api(`${path}/rollback`, { body: { publication_id: v.id, note } })).version); }
        catch (x) { setError((x as ApiError).message); setBusy(false); }
      }}>
        <p>The API will serve version {v.version}'s values straight away. Later versions stay in the history.</p>
        <label>Reason<textarea required minLength={3} maxLength={500} rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? "Restoring…" : `Restore version ${v.version}`}</button></div>
      </form>
    </Dialog>
  );
}
