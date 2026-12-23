import { useRef, useState } from "react";
import { Conditions } from "./Conditions.js";
import { fv, roleAtLeast, type CourseSnapshot, type VenueSnapshot } from "@hub/schema";
import { api, useLoad, type ApiError, type CourseDetail, type Licensed, type Me, type OsmCourse, type Place, type Picture, type Places, type Richness } from "../api.js";
import { countryName, Dialog, Empty, ErrorBox, fmtDate, fmtTime, fmtValue, Initials, Loaded, plural, Score, Search, Tag, Title, useSettled, WedgeMark } from "../ui.js";
import { CourseMap } from "./CourseMap.js";
import { Scorecard } from "./Scorecard.js";

const where = (p: Place) => [p.locality, p.region, p.country_code && countryName(p.country_code)].filter(Boolean).join(", ");

export function Courses() {
  const [text, setText] = useState("");
  const [country, setCountry] = useState("");
  const [band, setBand] = useState("");
  const [page, setPage] = useState(1);
  const q = useSettled(text);
  const load = useLoad<Places>(`/places?q=${encodeURIComponent(q)}&country=${country}&band=${band}&page=${page}`);
  // Keep the last list on screen while the next one loads, so typing doesn't make the page jump.
  const last = useRef<Places | null>(null);
  if (load.data) last.current = load.data;
  const d = load.data ?? last.current;
  const pages = d ? Math.ceil(d.total / 50) : 1;
  const nothing = d && d.total === 0;
  const found = !d ? "Loading…" : nothing ? "" : d.suggested ? `No exact match for “${q}”. Did you mean:` : q || country || band ? `${plural(d.total, "venue")} found` : plural(d.total, "venue");
  return (
    <>
      <Title sub="Every golf venue the hub knows about, with its courses.">Courses</Title>
      <section className="panel">
        <Search label="Find a venue or course" hint="Any part of the name, course or town, in any order. Small spelling mistakes are fine." value={text} onChange={(v) => { setText(v); setBand(""); setPage(1); }} found={found}>
          {d && d.countries.length > 1 && (
            <label className="finder-side">Country
              <select value={country} onChange={(e) => { setCountry(e.target.value); setPage(1); }}>
                <option value="">All countries</option>
                {d.countries.map((c) => <option key={c.code} value={c.code}>{countryName(c.code)} ({c.n.toLocaleString("en-GB")})</option>)}
              </select>
            </label>
          )}
          <label className="finder-side">How complete
            <select value={band} onChange={(e) => { setBand(e.target.value); setText(""); setPage(1); }}>
              <option value="">Any</option><option value="green">Green, 75% and over</option><option value="amber">Amber, 40% to 74%</option><option value="red">Red, under 40%</option>
            </select>
          </label>
        </Search>
        <p className="muted key">The percentage is how much of each course Wedge has from free sources or its own data. <WedgeMark /> means nothing on it needs golfapi.io.</p>
        {load.error ? <ErrorBox error={load.error} retry={load.reload} /> : !d ? null : nothing
          ? (q || country || band
            ? <Empty title="No matches">Try fewer words, or just the town.{country && " You're only looking in one country."}</Empty>
            : <Empty title="No venues yet"><a href="#/sources">Upload a file of venues</a>, then check and publish it.</Empty>)
          : (
            <>
              <ul className="rows">
                {d.places.map((p) => {
                  const body = (
                    <>
                      <Initials name={p.name ?? "Venue"} />
                      <span className="row-title">{p.name ?? "Unnamed venue"}</span>
                      <span className="row-meta">{[where(p), p.courses.length ? `${p.courses.slice(0, 3).map((x) => x.name ?? "Unnamed course").join(", ")}${p.courses.length > 3 ? ` and ${p.courses.length - 3} more` : ""}` : "No courses yet"].filter(Boolean).join(". ")}</span>
                      <span className="row-end">{p.own && <WedgeMark />}<Score score={p.score} band={p.band} /></span>
                      {!p.version && !p.courses.some((c) => c.version) && <Tag>{p.licensed ? "Provider only" : "Not published"}</Tag>}
                    </>
                  );
                  const only = p.version || p.licensed ? `#/venues/${p.id}` : p.courses.find((c) => c.version) ? `#/courses/${p.courses.find((c) => c.version)!.id}` : null;
                  return <li key={p.id}>{only ? <a href={only}>{body}</a> : <div>{body}</div>}</li>;
                })}
              </ul>
              {pages > 1 && (
                <nav className="pager" aria-label="Pages">
                  <button disabled={page === 1} onClick={() => { setPage(page - 1); scrollTo(0, 0); }}>Previous</button>
                  <span>Page {d.page} of {pages.toLocaleString("en-GB")}</span>
                  <button disabled={page >= pages} onClick={() => { setPage(page + 1); scrollTo(0, 0); }}>Next</button>
                </nav>
              )}
            </>
          )}
      </section>
    </>
  );
}

/** What we have on a venue, part by part, and where each part comes from. */
function Completeness({ r }: { r: Richness }) {
  const provider = r.parts.some((p) => p.from === "provider");
  return (
    <section className="panel" aria-labelledby="complete">
      <div className="section-head"><div><h2 id="complete">How complete it is</h2><p className="muted">{r.own ? "Everything here is free or Wedge's own." : provider ? `Counts free and Wedge's own data. With golfapi.io it's ${r.with_provider}%.` : "Counts free and Wedge's own data."}</p></div><span className="row-end">{r.own && <WedgeMark />}<Score score={r.score} band={r.band} /></span></div>
      <ul className="parts">{r.parts.map((p) => <li key={p.key}>{p.label}{p.from === "wedge" ? <WedgeMark /> : p.from === "provider" ? <Tag>golfapi.io</Tag> : <span className="muted">Missing</span>}</li>)}</ul>
    </section>
  );
}

function Pictures({ list, me, reload }: { list: Picture[]; me: Me; reload: () => Promise<void> }) {
  const [gone, setGone] = useState<string[]>([]);
  const [error, setError] = useState("");
  const show = list.filter((p) => !gone.includes(p.url));
  if (!show.length) return null;
  return (
    <section className="panel" aria-label="Pictures">
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="pictures">{show.map((p, i) => (
        <figure key={p.url}>
          <img src={p.url} alt={p.kind === "aerial" ? "The course from above" : p.title} width="960" height="600" loading={i ? "lazy" : "eager"} fetchPriority={i ? undefined : "high"} decoding="async" referrerPolicy="no-referrer" onError={() => setGone((g) => [...g, p.url])} />
          <figcaption>{p.page_url ? <a href={p.page_url} target="_blank" rel="noreferrer noopener">{p.title}<span className="visually-hidden"> (opens in a new tab)</span></a> : p.title}. {p.credit}, {p.licence_url ? <a href={p.licence_url} target="_blank" rel="noreferrer noopener">{p.licence}<span className="visually-hidden"> (opens in a new tab)</span></a> : p.licence}
            {p.id && roleAtLeast(me.role, "reviewer") && <button onClick={async () => { try { await api(`/photos/${p.id}/hide`, { body: {} }); await reload(); } catch (e) { setError((e as ApiError).message); } }}>Wrong picture<span className="visually-hidden">: {p.title}</span></button>}
          </figcaption>
        </figure>
      ))}</div>
    </section>
  );
}

const DETAIL = [["address", "Address"], ["locality", "Town or city"], ["region", "County or region"], ["postcode", "Postcode"], ["country_code", "Country"], ["phone", "Phone"], ["website", "Website"], ["holes_total", "Holes"], ["opened_year", "Opened"], ["designer", "Designed by"], ["driving_range", "Driving range"], ["opening_hours", "Opening times"], ["latitude", "Latitude"], ["longitude", "Longitude"]] as const;

const FROM_PROVIDER = { address: "address", locality: "locality", region: "region", postcode: "postcode", country_code: "country_code", phone: "phone", website: "website", latitude: "latitude", longitude: "longitude" } as Record<string, keyof Licensed["club"] | undefined>;

export function Venue({ id, me }: { id: string; me: Me }) {
  const load = useLoad<CourseDetail & { courses: Place["courses"]; ids: { system: string; value: string; method: string }[]; licensed: Licensed | null; osm: OsmCourse[]; richness: Richness; pictures: Picture[] }>(`/venues/${id}`);
  return (
    <Loaded load={load}>
      {(d) => {
        const s = d.current?.snapshot as VenueSnapshot | undefined;
        const p = d.licensed;
        const from = s ? [...new Set(Object.values(s.fields).map((v) => `${v.source_name} (${v.licence})`))] : [];
        const maps = d.osm.filter((o) => o.holes > 0 || o.greens > 0);
        // Ours always wins. The provider only fills a gap, and says so.
        const gaps = DETAIL.filter(([f]) => { const k = FROM_PROVIDER[f]; return k && p && (!s || fv(s.fields, f) === null) && p.club[k] !== null; });
        return (
          <>
            <Title sub={d.current ? `Version ${d.current.version}, published ${fmtDate(d.history[0]?.published_at)}` : "From the provider. We don't hold our own data on this venue yet."}>{String((s && fv(s.fields, "name")) ?? p?.club.name ?? "Unnamed venue")}</Title>
            <dl className="facts">
              <div><dt>Courses</dt><dd>{p?.courses.length || d.courses.length || "None yet"}</dd></div>
              <div><dt>Scorecards</dt><dd>{p?.courses.filter((c) => c.has_card).length || "None yet"}</dd></div>
              <div><dt>Holes mapped</dt><dd>{maps.reduce((n, o) => n + o.holes, 0) || "None yet"}</dd></div>
              <div><dt>Green positions</dt><dd>{p?.courses.reduce((n, c) => n + c.greens, 0) || "None yet"}</dd></div>
            </dl>
            <Pictures list={d.pictures} me={me} reload={load.reload} />
            <Completeness r={d.richness} />
            <section className="panel">
              <div className="section-head"><h2>Courses here</h2></div>
              {d.courses.length === 0 && !p?.courses.length ? <Empty title="No courses yet">No source we hold has a scorecard for this venue.</Empty> : (
                <ul className="rows">
                  {d.courses.map((c) => {
                    const body = <><span className="row-title">{c.name ?? "Unnamed course"}</span><span className="row-meta">{[c.holes_count && `${c.holes_count} holes`, c.par_total && `par ${c.par_total}`].filter(Boolean).join(", ")}</span>{c.version ? <Tag tone="good">Version {c.version}</Tag> : <Tag>Not published</Tag>}</>;
                    return <li key={c.id}>{c.version ? <a href={`#/courses/${c.id}`}>{body}</a> : <div>{body}</div>}</li>;
                  })}
                  {p?.courses.map((c) => (
                    <li key={c.id}><a href={`#/cards/${encodeURIComponent(c.id)}`}>
                      <span className="row-title">{c.name ?? (p.courses.length === 1 ? "Scorecard" : "Unnamed course")}</span>
                      <span className="row-meta">{[c.holes_count && `${c.holes_count} holes`, c.par_total && `par ${c.par_total}`, c.greens > 0 && `${c.greens} green positions`, "from golfapi.io"].filter(Boolean).join(", ")}</span>
                      {c.problems && <Tag tone="warn">Worth checking</Tag>}{c.has_card ? <Tag tone="good">Scorecard</Tag> : <Tag>No scorecard</Tag>}
                    </a></li>
                  ))}
                </ul>
              )}
            </section>
            <Conditions id={id} />
            {maps.map((o) => <section className="panel" key={o.id}><div className="section-head"><h2>{o.name ?? "Course map"}</h2></div><CourseMap course={o} /></section>)}
            <section className="panel">
              <div className="section-head"><h2>Details</h2></div>
              <dl className="details">
                {DETAIL.map(([f, label]) => {
                  const [theirs, fact] = [FROM_PROVIDER[f], !(f in FROM_PROVIDER)];
                  const v = (s && fv(s.fields, f)) ?? (theirs ? p?.club[theirs] : null) ?? null;
                  if (fact && v === null) return null;
                  return <div key={f}><dt>{label}</dt><dd>{v === null ? <span className="muted">Not set</span> : f === "country_code" ? countryName(String(v)) : f === "website" && /^https?:/.test(String(v)) ? <a href={String(v)} target="_blank" rel="noreferrer noopener">{String(v).replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}<span className="visually-hidden"> (opens in a new tab)</span></a> : v === "yes" ? "Yes" : String(v)}</dd></div>;
                })}
              </dl>
              <p className="muted">{from.length > 0 && `From ${from.join(", ")}. `}{gaps.length > 0 && `${s ? `${gaps.map(([, l]) => l).join(", ")} filled in` : "All"} from golfapi.io, for use inside Wedge only.`}</p>
              {p?.club.maybe_id && <p className="notice notice-warn">This may be the same as <a href={`#/venues/${p.club.maybe_id}`}>a venue we already hold</a>. The names or places don't match closely enough to link them automatically.</p>}
            </section>
            {(d.ids.length > 0 || p) && (
              <section className="panel">
                <div className="section-head"><div><h2>Same venue elsewhere</h2><p className="muted">How other systems refer to it. The Wedge ID stays the same if they change.</p></div></div>
                <dl className="details">
                  <div><dt>Wedge ID</dt><dd>{id}</dd></div>
                  {p && <div><dt>golfapi.io</dt><dd>{p.club.id.split(":")[1]}</dd></div>}
                  {d.ids.map((x) => <div key={x.system + x.value}><dt>{x.system}</dt><dd>{x.value}</dd></div>)}
                  {d.osm.map((o) => <div key={o.id}><dt>OpenStreetMap</dt><dd>{o.id}</dd></div>)}
                </dl>
              </section>
            )}
            {d.current && <History path={`/venues/${id}`} detail={d} me={me} reload={load.reload} />}
          </>
        );
      }}
    </Loaded>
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
