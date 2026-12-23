import { useLoad } from "../api.js";
import { Loaded, Title } from "../ui.js";

interface Row { n: number; state?: string; status?: string; review_status?: string; demand?: number }
interface Data { proposals: Row[]; sources: Row[]; courses: Row[]; requests: Row[] }
const count = (rows: Row[], key: string) => rows.find((r) => (r.state ?? r.status ?? r.review_status) === key)?.n ?? 0;

export function Overview() {
  const load = useLoad<Data>("/overview");
  return (
    <>
      <Title>Overview</Title>
      <Loaded load={load}>
        {(d) => {
          const waiting = count(d.proposals, "needs_review");
          const unreviewed = count(d.sources, "unreviewed");
          const requests = d.requests.reduce((a, r) => a + r.n, 0);
          return (
            <>
              <section className="lead">
                <p className="big">{waiting}</p>
                <div>
                  <h2>{waiting === 1 ? "proposal to review" : "proposals to review"}</h2>
                  {waiting > 0 ? <a className="button primary" href="#/review">Start reviewing</a> : <p>The queue is clear.</p>}
                </div>
              </section>
              <dl className="facts">
                <div><dt>Published courses</dt><dd>{count(d.courses, "published")}</dd></div>
                <div><dt>Proposed, not yet published</dt><dd>{count(d.courses, "proposed")}</dd></div>
                <div><dt>Sources waiting for a licence check</dt><dd>{unreviewed > 0 ? <a href="#/sources">{unreviewed}</a> : 0}</dd></div>
                <div><dt>Course requests</dt><dd>{requests || "None imported yet"}</dd></div>
              </dl>
            </>
          );
        }}
      </Loaded>
    </>
  );
}
