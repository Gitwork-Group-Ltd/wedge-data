import { useRef, useState } from "react";
import { FIELDS, roleAtLeast } from "@hub/schema";
import { api, useLoad, type ApiError, type ImportBatch, type Me, type Source } from "../api.js";
import { countryName, Dialog, Empty, fmtDate, Loaded, plural, Tag, Title } from "../ui.js";

const PART = 40;
export const BATCH_STATE = {
  uploading: { label: "Not finished", tone: "warn" }, needs_review: { label: "Needs checking", tone: "warn" }, publishing: { label: "Part published", tone: "warn" },
  done: { label: "Published", tone: "good" }, rejected: { label: "Rejected", tone: "plain" },
} as const;

interface VenueRow { id: { system: string; value: string }; values: Record<string, string | number> }
/** A file made for the hub. It carries the terms of its sources, so nobody has to type them in. */
interface HubFile {
  hub_file: 1;
  title: string;
  sources: Record<string, unknown>[];
  venues?: { source: string; title: string; url: string | null; fetched_at: string; rows: VenueRow[] }[];
  equipment?: { source: string; title: string; url: string; fetched_at: string; claims: unknown[] }[];
}

function read(text: string): HubFile {
  let f: HubFile;
  try { f = JSON.parse(text) as HubFile; } catch { throw new Error("That isn't a hub file. It should end in .json."); }
  if (f?.hub_file !== 1 || typeof f.title !== "string" || !Array.isArray(f.sources)) throw new Error("That file wasn't made for the hub.");
  return f;
}
const hash = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");

export function Upload({ me, onChange }: { me: Me; onChange: () => Promise<unknown> }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<HubFile | null>(null);
  const [terms, setTerms] = useState<Source[] | null>(null);
  const [at, setAt] = useState<{ done: number; of: number; doing: string } | null>(null);
  const [error, setError] = useState("");
  const [sent, setSent] = useState<{ models: number; venues: number; batch: string | null } | null>(null);
  const admin = roleAtLeast(me.role, "admin");
  if (!roleAtLeast(me.role, "reviewer")) return null;

  async function choose(f: File | undefined) {
    setError(""); setFile(null); setTerms(null); setSent(null);
    if (!f) return;
    try {
      const h = read(await f.text());
      // Sources are only added by an admin. Anyone else can send data from ones already here.
      const all = admin ? (await api<{ sources: Source[] }>("/sources/propose", { body: { sources: h.sources } })).sources
        : (await api<{ sources: Source[] }>("/sources")).sources.filter((s) => h.sources.some((x) => x.name === s.name));
      if (all.length < h.sources.length) throw new Error("This file uses a source the hub doesn't have yet. Ask an admin to upload it.");
      setFile(h); setTerms(all);
      await onChange();
    } catch (e) { setError((e as Error).message); }
  }
  async function approve(s: Source) {
    setError("");
    try {
      await api(`/sources/${s.id}/review`, { body: { status: "approved" } });
      setTerms((t) => t!.map((x) => (x.id === s.id ? { ...x, review_status: "approved" } : x)));
      await onChange();
    } catch (e) { setError((e as ApiError).message); }
  }
  async function send() {
    const id = (name: string) => terms!.find((s) => s.name === name)!.id;
    const lists = (file!.venues ?? []).map((v) => ({ ...v, parts: Array.from({ length: Math.ceil(v.rows.length / PART) }, (_, i) => v.rows.slice(i * PART, (i + 1) * PART)) }));
    const models = file!.equipment ?? [];
    const of = models.length + lists.reduce((n, l) => n + l.parts.length, 0);
    let done = 0;
    let batch: string | null = null;
    setError(""); setSent(null);
    try {
      for (const m of models) {
        setAt({ done, of, doing: m.title });
        await api("/imports/equipment", { body: { source_id: id(m.source), title: m.title, url: m.url, fetched_at: m.fetched_at, claims: m.claims } });
        done++;
      }
      for (const l of lists) {
        const b: { id: string; state: string } = await api("/imports", { body: { source_id: id(l.source), title: l.title, url: l.url, fetched_at: l.fetched_at, file_hash: await hash(JSON.stringify(l.rows)), parts: l.parts.length } });
        batch = b.id;
        if (b.state !== "uploading") { done += l.parts.length; continue; }
        for (const [i, rows] of l.parts.entries()) {
          setAt({ done, of, doing: l.title });
          await api(`/imports/${b.id}/parts/${i + 1}`, { method: "PUT", body: { rows } });
          done++;
        }
      }
      setSent({ models: models.length, venues: lists.reduce((n, l) => n + l.rows.length, 0), batch });
      setFile(null); setTerms(null);
      if (input.current) input.current.value = "";
    } catch (e) { setError(`${(e as Error).message} Choose Send again to carry on where it stopped.`); }
    setAt(null);
    await onChange();
  }

  const venues = (file?.venues ?? []).reduce((n, v) => n + v.rows.length, 0);
  const models = file?.equipment?.length ?? 0;
  const blocked = terms?.filter((s) => s.review_status !== "approved") ?? [];
  return (
    <section className="panel" aria-labelledby="upload">
      <div className="section-head"><div><h2 id="upload">Upload a file</h2><p className="muted">Venues or equipment, with their sources already filled in. Nothing goes live until someone checks it.</p></div></div>
      <label className="upload">Hub file (.json)<input ref={input} type="file" accept=".json,application/json" disabled={at !== null} onChange={(e) => void choose(e.target.files?.[0])} /></label>
      <div aria-live="polite">
        {error && <p className="notice notice-bad">{error}</p>}
        {sent && <p className="notice notice-good">Sent. {sent.models > 0 && <><a href="#/review">Review {plural(sent.models, "model")}</a>. </>}{sent.batch && <a href={`#/imports/${sent.batch}`}>Check {plural(sent.venues, "venue")}</a>}</p>}
      </div>
      {file && terms && (
        <div className="upload-ready">
          <p><strong>{file.title}</strong><br />{[venues && plural(venues, "venue"), models && plural(models, "model")].filter(Boolean).join(" and ")} from {plural(terms.length, "source")}.</p>
          {blocked.length > 0 && (
            <>
              <h3>Check these sources first</h3>
              <ul className="sources">
                {blocked.map((s) => (
                  <li key={s.id} className="conflict">
                    <p><strong>{s.name}</strong>. {s.licence}. <a href={s.terms_url} target="_blank" rel="noreferrer noopener">Read terms<span className="visually-hidden"> for {s.name} (opens in a new tab)</span></a></p>
                    <p className="muted">{s.can_redistribute ? "Can be stored and published." : "Can be stored, not published."} {s.notes}</p>
                    {s.review_status === "rejected" ? <p>This source was rejected, so the file can't be sent.</p> : admin ? <button onClick={() => approve(s)}>Approve<span className="visually-hidden"> {s.name}</span></button> : <p>An admin needs to approve it.</p>}
                  </li>
                ))}
              </ul>
            </>
          )}
          {at ? <><label htmlFor="sending">Sending {at.doing}</label><progress id="sending" value={at.done} max={at.of} /></>
            : <button className="primary" disabled={blocked.length > 0} onClick={send}>Send to be checked</button>}
        </div>
      )}
    </section>
  );
}

interface Detail { import: ImportBatch & { parts: number }; sample: VenueRow[]; held: { row: VenueRow; like: { id: string; name: string | null }; reasons?: string[]; clash?: { field: string; ours: string | number; from: string; theirs: string | number }[] }[] }
const place = (v: VenueRow["values"]) => [v.locality, v.region, v.postcode].filter(Boolean).join(", ");

/** Look over a list of venues, then publish or reject all of it. */
export function ImportPage({ id, me }: { id: string; me: Me }) {
  const load = useLoad<Detail>(`/imports/${id}`);
  const [run, setRun] = useState<{ done: number; of: number } | null>(null);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState<"publish" | "reject" | null>(null);
  const [note, setNote] = useState("");
  const can = roleAtLeast(me.role, "reviewer");

  async function publish() {
    setAsking(null); setError("");
    let b = load.data!.import as ImportBatch;
    try {
      setRun({ done: Math.min(b.venues, b.published + b.linked + b.changed + b.held), of: b.venues });
      do {
        b = await api<ImportBatch>(`/imports/${id}/publish`, { body: {} });
        setRun({ done: Math.min(b.venues, b.published + b.linked + b.changed + b.held), of: b.venues });
      } while (b.state === "publishing");
    } catch (e) { setError(`${(e as ApiError).message} What was published stays. Choose Carry on to finish the rest.`); }
    setRun(null);
    await load.reload();
  }
  async function reject() {
    try { await api(`/imports/${id}/reject`, { body: { note } }); setAsking(null); await load.reload(); } catch (e) { setError((e as ApiError).message); setAsking(null); }
  }
  return (
    <Loaded load={load}>
      {({ import: b, sample, held }) => {
        const open = b.state === "needs_review" || b.state === "publishing";
        return (
          <>
            <Title sub={`Sent ${fmtDate(b.created_at)}. ${b.source_name}, ${b.licence}.`}>{b.title}</Title>
            <div aria-live="polite">{error && <p className="notice notice-bad">{error}</p>}{b.state === "done" && <p className="notice notice-good">Published. <a href="#/courses">See the venues</a></p>}</div>
            <dl className="facts">
              <div><dt>Venues</dt><dd>{b.venues.toLocaleString("en-GB")}</dd></div>
              <div><dt>Published</dt><dd>{b.published.toLocaleString("en-GB")}</dd></div>
              <div><dt>Already here</dt><dd>{b.linked.toLocaleString("en-GB")}</dd></div>
              {b.changed > 0 && <div><dt>Brought up to date</dt><dd>{b.changed.toLocaleString("en-GB")}</dd></div>}
              <div><dt>Not sure</dt><dd>{b.held.toLocaleString("en-GB")}</dd></div>
            </dl>
            {open && can && (
              <section className="panel" aria-labelledby="decide">
                <div className="section-head">
                  <div><h2 id="decide">Your decision</h2><p className="muted">Publishing serves every venue in this list through the Data API, with its source shown. Ones that look like a venue you already have are kept back.</p></div>
                  {!run && <div className="head-actions">{b.state === "needs_review" && <button onClick={() => setAsking("reject")}>Reject</button>}<button className="primary" onClick={() => (b.state === "publishing" ? publish() : setAsking("publish"))}>{b.state === "publishing" ? "Carry on" : "Publish all"}</button></div>}
                </div>
                {run && <><label htmlFor="publishing">Publishing. Keep this page open.</label><progress id="publishing" value={run.done} max={run.of} /><p className="muted">{run.done.toLocaleString("en-GB")} of {run.of.toLocaleString("en-GB")}</p></>}
              </section>
            )}
            {held.length > 0 && (
              <section className="panel" aria-labelledby="held">
                <div className="section-head"><div><h2 id="held">Not sure about these</h2><p className="muted">Each one is close to a venue you already have, or says something different from another source. Nothing was overwritten.</p></div></div>
                <ul className="rows">{held.map((h) => <li key={h.row.id.value}><a href={`#/venues/${h.like.id}`}><span className="row-title">{String(h.row.values.name)}</span><span className="row-meta">{h.clash ? h.clash.map((c) => `${FIELDS.venue[c.field]?.label ?? c.field}: ${c.from} says ${c.ours}, this list says ${c.theirs}`).join(". ") : `Looks like ${h.like.name ?? "an unnamed venue"}: ${h.reasons?.join(", ")}`}</span></a></li>)}</ul>
              </section>
            )}
            {sample.length > 0 && (
              <section className="panel" aria-labelledby="sample">
                <div className="section-head"><div><h2 id="sample">A look at the list</h2><p className="muted">{plural(sample.length, "venue")} taken from across the file.</p></div></div>
                <div className="table-wrap"><table className="stack">
                  <thead><tr><th scope="col">Venue</th><th scope="col">Where</th><th scope="col">Phone</th><th scope="col">Website</th></tr></thead>
                  <tbody>{sample.map((r) => (
                    <tr key={r.id.value}>
                      <th scope="row">{String(r.values.name)}</th>
                      <td data-label="Where">{place(r.values) || countryName(String(r.values.country_code))}</td>
                      <td data-label="Phone">{r.values.phone ?? <span className="muted">Not set</span>}</td>
                      <td data-label="Website">{r.values.website ? String(r.values.website).replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/, "") : <span className="muted">Not set</span>}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
              </section>
            )}
            {b.state === "rejected" && <div className="panel"><Empty title="Rejected">{b.note ?? "Nothing from this list was published."}</Empty></div>}
            {asking === "publish" && (
              <Dialog title={`Publish ${plural(b.venues, "venue")}?`} onClose={() => setAsking(null)}>
                <p>They'll be served straight away as approved by you. You can restore or replace any one of them later.</p>
                <div className="actions"><button type="button" onClick={() => setAsking(null)}>Cancel</button><button className="primary" onClick={publish}>Publish all</button></div>
              </Dialog>
            )}
            {asking === "reject" && (
              <Dialog title="Reject this list?" onClose={() => setAsking(null)}>
                <form onSubmit={(e) => { e.preventDefault(); void reject(); }}>
                  <p>None of it will be published, and the waiting rows are deleted.</p>
                  <label>Reason<textarea required minLength={3} maxLength={500} rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></label>
                  <div className="actions"><button type="button" onClick={() => setAsking(null)}>Cancel</button><button className="danger">Reject list</button></div>
                </form>
              </Dialog>
            )}
          </>
        );
      }}
    </Loaded>
  );
}
