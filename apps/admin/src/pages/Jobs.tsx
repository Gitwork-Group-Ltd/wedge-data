import { useFresh, useLoad } from "../api.js";
import { Empty, fmtTime, Loaded, plural, Tag, Title } from "../ui.js";

type State = "ok" | "failed" | "late" | "paused" | "off" | "new";
interface Job { id: string; name: string; what: string; often: string; state: State; why: string | null; last_at: string | null; next_at: string | null; today: { runs: number; busy: number; failed: number; seconds: number | null }; did: string | null; did_at: string | null }
interface Used { used: number; limit: number; stop: number }
export interface JobsData {
  jobs: Job[]; errors: { id: string; job: string; at: string; message: string; stopped: boolean }[]; sites: { why: string; n: number }[];
  paused: { by: "reads" | "writes"; until: string } | null;
  waiting: { venues: number; lists: number; pages: number; a_day: number; days: number };
  allowance: { ai: { used: number; limit: number; connected: boolean }; reads: Used; writes: Used & { publishing: number } };
}
const STATE: Record<State, [tone: "good" | "warn" | "bad" | "plain", label: string]> = { ok: ["good", "Running"], failed: ["bad", "Last run failed"], late: ["bad", "Late"], paused: ["warn", "Paused"], off: ["plain", "Off"], new: ["plain", "Not run yet"] };
const num = (n: number) => n.toLocaleString("en-GB");
const near = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto" });
/** "3 minutes ago", or "in 12 minutes". Anything over a day gets its date. */
export function when(iso: string): string {
  const m = Math.round((Date.parse(iso) - Date.now()) / 60_000);
  return Math.abs(m) < 1 ? "now" : Math.abs(m) < 60 ? near.format(m, "minute") : Math.abs(m) < 1440 ? near.format(Math.round(m / 60), "hour") : fmtTime(iso);
}
const When = ({ at }: { at: string }) => <time dateTime={at} title={fmtTime(at)}>{when(at)}</time>;

/** One line that says whether anything's wrong. */
export function health(d: JobsData): { tone: "good" | "warn" | "bad"; title: string; more: string } {
  const bad = d.jobs.filter((j) => j.state === "failed" || j.state === "late"), on = d.jobs.filter((j) => j.state === "ok").length;
  const today = d.errors.filter((e) => e.at.slice(0, 10) === new Date().toISOString().slice(0, 10)).length;
  const errors = today ? `${today >= 25 ? "25 or more problems" : plural(today, "problem")} noted today.` : "No problems today.";
  if (bad.length) return { tone: "bad", title: bad.length === 1 ? `${bad[0]!.name} needs a look` : `${bad.length} jobs need a look`, more: errors };
  if (d.paused) return { tone: "warn", title: "Paused until midnight UTC", more: `The hub has used its share of today's free database ${d.paused.by}. It starts again by itself, and everything else still works. ${errors}` };
  // Off by choice isn't a fault, and a new job just hasn't had its turn.
  const fresh = d.jobs.filter((j) => j.state === "new").length;
  return { tone: "good", title: `${on} of ${d.jobs.length} jobs running`, more: `${fresh ? `${plural(fresh, "job")} ${fresh === 1 ? "hasn't" : "haven't"} run yet. ` : ""}${errors}` };
}

/** The hub's timers: what each does, when it runs next and what went wrong. */
export function Jobs() {
  const load = useLoad<JobsData>("/jobs");
  useFresh(load);
  return (
    <>
      <Title sub="What the hub does by itself, when, and anything that went wrong. This page updates every 30 seconds.">Jobs</Title>
      <Loaded load={load}>{(d) => { const h = health(d); return (
        <>
          <div className={`notice notice-${h.tone}`} role="status"><h2>{h.title}</h2><p>{h.more}</p></div>
          <section className="panel" aria-labelledby="timers">
            <div className="section-head"><div><h2 id="timers">Every job</h2><p className="muted">Times are in your own time zone. &ldquo;Had work&rdquo; counts the runs that found something to do.</p></div></div>
            <div className="table-wrap" role="region" aria-label="Jobs table" tabIndex={0}>
              <table className="stack jobs">
                <thead><tr><th scope="col">Job</th><th scope="col">Status</th><th scope="col">Last run</th><th scope="col">Next run</th><th scope="col">Today</th><th scope="col">Last thing it did</th></tr></thead>
                <tbody>{d.jobs.map((j) => (
                  <tr key={j.id}>
                    <th scope="row"><strong>{j.name}</strong><span className="muted">{j.what}. {j.often}.</span></th>
                    <td data-label="Status"><Tag tone={STATE[j.state][0]}>{STATE[j.state][1]}</Tag>{j.why && <span className="muted">{j.why}</span>}</td>
                    <td data-label="Last run">{j.last_at ? <When at={j.last_at} /> : "Never"}</td>
                    <td data-label="Next run">{j.next_at ? <When at={j.next_at} /> : "Not planned"}</td>
                    <td data-label="Today"><span>{plural(j.today.runs, "run")}</span><span className="muted">{num(j.today.busy)} had work{j.today.failed > 0 && <>, <strong className="bad">{num(j.today.failed)} failed</strong></>}{j.today.seconds !== null && `, ${j.today.seconds}s each`}</span></td>
                    <td data-label="Last thing it did" className="wrap">{j.did ? <><span>{j.did}</span><span className="muted"><When at={j.did_at!} /></span></> : <span className="muted">Nothing in the last week</span>}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </section>
          <dl className="facts">
            <div><dt>Venues waiting to publish</dt><dd>{num(d.waiting.venues)}</dd></div>
            <div><dt>Venue lists waiting</dt><dd>{num(d.waiting.lists)}</dd></div>
            <div><dt>Days left at {num(d.waiting.a_day)} a day</dt><dd>{num(d.waiting.days)}</dd></div>
            <div><dt>Web pages waiting to be read</dt><dd>{num(d.waiting.pages)}</dd></div>
          </dl>
          <section className="panel" aria-labelledby="problems">
            <div className="section-head"><div><h2 id="problems">Problems</h2><p className="muted">The latest 25, kept for 30 days. The hub carries on and tries again by itself.</p></div></div>
            {!d.errors.length ? <Empty title="No problems">Nothing has gone wrong in the last 30 days.</Empty> : (
              <ul className="rows">{d.errors.map((e) => <li key={e.id}><div><span className="row-title">{e.job}</span><span className="row-meta">{e.message}</span><span className="row-end"><When at={e.at} />{e.stopped ? <Tag tone="bad">Run failed</Tag> : <Tag tone="warn">Carried on</Tag>}</span></div></li>)}</ul>
            )}
          </section>
          {d.sites.length > 0 && <section className="panel" aria-labelledby="unread">
            <div className="section-head"><div><h2 id="unread">Websites it couldn't read</h2><p className="muted">Not faults of ours. When a site says no, the hub leaves it alone and tries again when its next visit is due.</p></div></div>
            <ul className="rows">{d.sites.map((s) => <li key={s.why}><div><span className="row-meta">{s.why}</span><Tag>{plural(s.n, "page")}</Tag></div></li>)}</ul>
          </section>}
          <section className="panel allowance" aria-labelledby="allowance">
            <h2 id="allowance">Today's free allowance</h2>
            <Bar id="ai" label="AI" used={d.allowance.ai.used} limit={d.allowance.ai.limit}>{d.allowance.ai.connected ? "Sorting stops at two thirds, so there's always room for questions and scorecards." : "No AI model is connected."}</Bar>
            {(["reads", "writes"] as const).map((k) => <Bar key={k} id={k} label={`Database ${k}`} used={d.allowance[k].used} limit={d.allowance[k].limit}>
              {d.allowance[k].used >= d.allowance[k].stop ? "The jobs have stopped until midnight UTC. Everything else still works." : `${k === "writes" ? `Publishing stops at ${num(d.allowance.writes.publishing)} and the other jobs` : "The jobs stop"} at ${num(d.allowance[k].stop)}, so there's always room for people and apps.`}</Bar>)}
          </section>
        </>
      ); }}</Loaded>
    </>
  );
}

const Bar = ({ id, label, used, limit, children }: { id: string; label: string; used: number; limit: number; children: string }) => (
  <div><h3 id={`allow-${id}`}>{label}</h3><progress max={limit} value={Math.min(used, limit)} aria-labelledby={`allow-${id}`} /><p className="muted">{num(used)} of {num(limit)} used. {children}</p></div>
);
