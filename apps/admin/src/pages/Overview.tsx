import { useFresh, useLoad, type AuditEntry, type DataMapData, type ReviewData, type Source } from "../api.js";
import { Empty, fmtDate, fmtTime, Loaded, StatCard, Title } from "../ui.js";
import { Standing, type StandingData } from "./Standing.js";
import { BusinessLine } from "./Business.js";
import { health, type JobsData } from "./Jobs.js";
import { actionLabel } from "./Audit.js";

interface Row { n: number; state?: string; status?: string; review_status?: string }
interface Data { waiting: number; proposals: Row[]; sources: Row[]; courses: Row[]; requests: Row[] }
const count = (rows: Row[], key: string) => rows.find((r) => (r.state ?? r.status ?? r.review_status) === key)?.n ?? 0;

export function Overview({ admin }: { admin: boolean }) {
  const load = useLoad<Data>("/overview");
  const standing = useLoad<StandingData>("/coverage");
  const map = useLoad<DataMapData>("/map");
  const queue = useLoad<ReviewData>("/review");
  const sources = useLoad<{ sources: Source[] }>("/sources");
  const jobs = useLoad<JobsData>("/jobs");
  const audit = useLoad<{ entries: AuditEntry[] }>("/audit?limit=6");
  useFresh(load, map, queue, sources, audit, jobs);
  return (
    <>
      <Title sub="What's waiting, what's live and what changed last.">Dashboard</Title>
      <Loaded load={load}>
        {(d) => {
          const proposed = count(d.courses, "proposed");
          const requests = d.requests.reduce((a, r) => a + r.n, 0);
          return (
            <ul className="stats">
              <StatCard icon="check" label="To review" value={d.waiting} caption={d.waiting ? "Checked, and waiting for you" : "Nothing needs you"} href="#/review" />
              <StatCard icon="map" label="Venues live" value={map.data?.hub.venues ?? 0} caption={map.error ? "Didn't load" : "Clubs and courses with contact details"} href="#/courses" />
              <StatCard icon="golf-hole" label="Scorecards held" value={map.data?.licensed.cards ?? 0} caption={map.data ? `From golfapi.io, ${map.data.licensed.linked.toLocaleString("en-GB")} clubs matched to ours` : "Didn't load"} href="#/courses" />
              <StatCard icon="map" label="Holes mapped" value={map.data?.osm.holes ?? 0} caption={map.data ? `On ${map.data.osm.courses.toLocaleString("en-GB")} OpenStreetMap courses` : "Didn't load"} href="#/courses" />
              <StatCard icon="map" label="Courses live" value={count(d.courses, "published")} caption={proposed ? `${proposed} more proposed` : "Served by the Data API"} href="#/courses" />
              <StatCard icon="bag" label="Equipment live" value={map.data?.hub.equipment ?? 0} caption={map.error ? "Didn't load" : "Models served by the Data API"} href="#/equipment" />
              <StatCard icon="golf-hole" label="Course requests" value={requests} caption={requests ? "Asked for in the Wedge app" : "None imported yet"} href="#/requests" />
              <StatCard icon="hourglass" label="Jobs running" value={jobs.data?.jobs.filter((j) => j.state === "ok").length ?? 0} caption={jobs.data ? ((h) => (h.tone === "good" ? h.more : h.title))(health(jobs.data)) : jobs.error ? "Didn't load" : "Loading…"} href="#/jobs" />
            </ul>
          );
        }}
      </Loaded>

      <Loaded load={standing}>{(d) => <Standing d={d} link />}</Loaded>
      {admin && <BusinessLine />}

      <div className="split">
        <section className="panel" aria-labelledby="queue">
          <div className="section-head">
            <div><h2 id="queue">Waiting for you</h2><p className="muted">The hub checks everything first. This is what's left.</p></div>
            {!!queue.data && !queue.data.pilot && !!(queue.data.look.length || queue.data.ready.length) && <a className="button primary" href="#/review">Open Review</a>}
          </div>
          <Loaded load={queue}>
            {({ pilot, look, ready, also }) => (pilot || (!look.length && !ready.length && !also.lists)) && !also.sources ? <Empty title="Nothing needs you">Anything new is checked first.</Empty> : (
              <ul className="rows">
                {!pilot && look.slice(0, 4).map((p) => <li key={p.id}><a href="#/review"><span className="row-title">{p.title}</span><span className="row-meta">{p.reasons[0]?.text}</span></a></li>)}
                {!pilot && ready.length > 0 && <li><a href="#/review"><span className="row-title">{ready.length} ready to publish</span><span className="row-meta">They passed every check</span></a></li>}
                {!pilot && also.lists > 0 && <li><a href="#/sources"><span className="row-title">{also.lists} venue lists to publish</span><span className="row-meta">{also.list_venues.toLocaleString("en-GB")} new venues</span></a></li>}
                {also.sources > 0 && <li><a href="#/sources"><span className="row-title">{also.sources} sources to approve</span><span className="row-meta">Check their terms, then approve several at once</span></a></li>}
              </ul>
            )}
          </Loaded>
        </section>

        <section className="panel" aria-labelledby="terms">
          <div className="section-head"><div><h2 id="terms">Sources</h2><p className="muted">Imports only run from approved ones.</p></div></div>
          <Loaded load={sources}>
            {({ sources: all }) => {
              const ok = all.filter((s) => s.review_status === "approved").length;
              const open = all.filter((s) => s.review_status === "unreviewed").length;
              return all.length === 0 ? <Empty title="No sources yet"><a href="#/sources">Add the first one</a></Empty> : (
                <>
                  <dl className="pairs">
                    <div><dt>Approved</dt><dd>{ok}</dd></div>
                    <div><dt>Recorded</dt><dd>{all.length}</dd></div>
                  </dl>
                  <progress max={all.length} value={ok} aria-label="Sources approved" />
                  <p>{open > 0 ? <a href="#/sources">{open === 1 ? "1 needs its terms checked" : `${open} need their terms checked`}</a> : "Every source has been checked."}</p>
                </>
              );
            }}
          </Loaded>
        </section>
      </div>

      <section className="panel" aria-labelledby="recent">
        <div className="section-head"><div><h2 id="recent">Latest activity</h2></div><a className="button" href="#/audit">View all</a></div>
        <Loaded load={audit}>
          {({ entries }) => entries.length === 0 ? <Empty title="No activity yet" /> : (
            <ul className="rows">
              {entries.map((e) => <li key={e.id}><div><span className="row-title">{actionLabel(e.action)}</span><span className="row-meta">{e.actor.startsWith("token:") ? "Machine token" : e.actor}, {fmtTime(e.at)}</span></div></li>)}
            </ul>
          )}
        </Loaded>
      </section>
    </>
  );
}
