import { useState } from "react";
import { roleAtLeast, SOURCE_KINDS, type SourceKind } from "@hub/schema";
import { api, useLoad, type ApiError, type ImportBatch, type Me, type Source } from "../api.js";
import { Dialog, Empty, fmtDate, Loaded, plural, Search, Tag, Title } from "../ui.js";
import { BATCH_STATE, Upload } from "./Import.js";

const KIND: Record<SourceKind, string> = { open_data: "Open data", venue_site: "Golf club or venue website", maker_site: "Equipment maker website", user_contributed: "Contributed by players", provider_reference: "Commercial provider", osm: "OpenStreetMap", fixture: "Fictional test data" };
const RIGHTS = [["can_store", "Store it"], ["can_redistribute", "Publish it"], ["can_use_with_ai", "Use it with AI"], ["share_alike", "Share-alike applies"]] as const;

export function Sources({ me }: { me: Me }) {
  const load = useLoad<{ sources: Source[] }>("/sources");
  const imports = useLoad<{ imports: ImportBatch[] }>("/imports");
  const [editing, setEditing] = useState<Source | "new" | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const admin = roleAtLeast(me.role, "admin");
  const [many, setMany] = useState(false);
  const [find, setFind] = useState("");
  const waiting = load.data?.sources.filter((s) => s.review_status === "unreviewed") ?? [];
  async function review(s: Source, status: "approved" | "rejected") {
    setError(""); setMessage("");
    try { await api(`/sources/${s.id}/review`, { body: { status } }); await load.reload(); setMessage(`${s.name} ${status}.`); }
    catch (e) { setError((e as ApiError).message); }
  }
  return (
    <>
      <Title sub="Every place the hub's data comes from. Nothing is imported from a source until its terms are recorded and approved here.">Sources</Title>
      <div aria-live="polite">{message && <p className="notice notice-good">{message}</p>}{error && <p className="notice notice-bad">{error}</p>}</div>
      <Upload me={me} onChange={() => Promise.all([load.reload(), imports.reload()])} />
      {!!imports.data?.imports.length && (
        <section className="panel" aria-labelledby="uploads">
          <div className="section-head"><h2 id="uploads">Uploaded lists</h2></div>
          <ul className="rows">
            {imports.data.imports.map((b) => (
              <li key={b.id}><a href={`#/imports/${b.id}`}>
                <span className="row-title">{b.title}</span>
                <span className="row-meta">{[b.venues ? plural(b.venues, "venue") : null, b.state === "publishing" && `${b.published.toLocaleString("en-GB")} published so far`, `sent ${fmtDate(b.created_at)}`].filter(Boolean).join(", ")}</span>
                <Tag tone={BATCH_STATE[b.state].tone}>{BATCH_STATE[b.state].label}</Tag>
              </a></li>
            ))}
          </ul>
        </section>
      )}
      <div className="section-head list-head"><h2>Where data comes from</h2>{admin && <span className="actions-inline">{!!waiting.length && <button className="primary" onClick={() => setMany(true)}>Approve several</button>}<button onClick={() => setEditing("new")}>Add source</button></span>}</div>
      <Loaded load={load}>
        {({ sources }) => {
          const words = find.toLowerCase().split(/\s+/).filter(Boolean);
          const shown = sources.filter((s) => { const text = `${s.name} ${KIND[s.kind]} ${s.licence} ${s.notes ?? ""}`.toLowerCase(); return words.every((w) => text.includes(w)); });
          return sources.length === 0 ? <div className="panel"><Empty title="No sources yet">Add one with its licence and terms before importing anything.</Empty></div> : (
          <>
          <section className="panel"><Search label="Find a source" hint="By name, licence or what it gives, such as weather or outlines." value={find} onChange={setFind} found={words.length ? `${plural(shown.length, "source")} found` : `${plural(sources.filter((s) => s.review_status === "approved").length, "source")} in use`} /></section>
          <ul className="sources">
            {shown.map((s) => (
              <li key={s.id} className="panel">
                <div className="source-head">
                  <h2>{s.name}</h2>
                  <Tag tone={s.review_status === "approved" ? "good" : s.review_status === "rejected" ? "bad" : "warn"}>{s.review_status === "unreviewed" ? "Needs review" : s.review_status === "approved" ? "Approved" : "Rejected"}</Tag>
                </div>
                {s.notes && <p className="wrap">{s.notes}</p>}
                <p className="muted">{KIND[s.kind]}. {s.licence}. Terms checked {fmtDate(s.date_checked)}. <a href={s.terms_url} target="_blank" rel="noreferrer noopener">Read terms<span className="visually-hidden"> for {s.name} (opens in a new tab)</span></a></p>
                <ul className="rights">
                  {RIGHTS.slice(0, 3).map(([k, label]) => <li key={k} className={s[k] ? "yes" : "no"}>{s[k] ? "Can" : "Can't"} {label.replace(" it", "").replace(/^./, (x) => x.toLowerCase())}</li>)}
                  {s.share_alike === 1 && <li className="no">Share-alike, kept out of the main database</li>}
                  {s.origin === "unknown" && <li className="no">Origin unknown, can't be published</li>}
                  {s.max_cache_days && <li>Keep for {s.max_cache_days} days at most</li>}
                </ul>
                {admin && (
                  <p className="actions-inline">
                    <button onClick={() => setEditing(s)}>Edit<span className="visually-hidden"> {s.name}</span></button>
                    {s.review_status !== "approved" && <button onClick={() => review(s, "approved")}>Approve<span className="visually-hidden"> {s.name}</span></button>}
                    {s.review_status !== "rejected" && <button onClick={() => review(s, "rejected")}>Reject<span className="visually-hidden"> {s.name}</span></button>}
                  </p>
                )}
              </li>
            ))}
          </ul>
          </>
          );
        }}
      </Loaded>
      {many && <ApproveMany sources={waiting} onClose={() => setMany(false)} onDone={async (text) => { setMany(false); await load.reload(); setMessage(text); }} />}
      {editing && <Edit source={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={async (name) => { setEditing(null); await load.reload(); setMessage(`${name} saved. It needs review before use.`); }} />}
    </>
  );
}

/** Everything waiting, with what each one's terms say, so an admin can approve several in one go. Nothing is ticked for them. */
function ApproveMany({ sources, onClose, onDone }: { sources: Source[]; onClose: () => void; onDone: (message: string) => void }) {
  const [on, setOn] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const all = on.length === sources.length;
  return (
    <Dialog title="Approve several sources" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError("");
        try { for (const id of on) await api(`/sources/${id}/review`, { body: { status: "approved" } }); onDone(`${plural(on.length, "source")} approved.`); }
        catch (x) { setError(`${(x as ApiError).message} Close this to see which ones went through.`); setBusy(false); }
      }}>
        <p>Approving says you're happy with a source's terms. Its data can then come in.</p>
        <label className="check"><input type="checkbox" checked={all} onChange={() => setOn(all ? [] : sources.map((s) => s.id))} />Tick all {sources.length}</label>
        <ul className="ticks">{sources.map((s) => (
          <li key={s.id}>
            <label className="check"><input type="checkbox" checked={on.includes(s.id)} onChange={() => setOn(on.includes(s.id) ? on.filter((x) => x !== s.id) : [...on, s.id])} />{s.name}</label>
            <p className="muted">{s.licence}. {s.notes && `${s.notes} `}<a href={s.terms_url} target="_blank" rel="noreferrer noopener">Read terms<span className="visually-hidden"> for {s.name} (opens in a new tab)</span></a></p>
          </li>
        ))}</ul>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy || !on.length}>{busy ? "Approving…" : on.length ? `Approve ${on.length}` : "Approve"}</button></div>
      </form>
    </Dialog>
  );
}

function Edit({ source, onClose, onDone }: { source: Source | null; onClose: () => void; onDone: (name: string) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={source ? `Edit ${source.name}` : "Add source"} onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const text = (k: string) => String(f.get(k) ?? "").trim();
        const body = {
          name: text("name"), kind: text("kind"), licence: text("licence"), terms_url: text("terms_url"), date_checked: text("date_checked"), attribution: text("attribution"),
          max_cache_days: text("max_cache_days") ? Number(text("max_cache_days")) : null, origin: f.has("unknown") ? "unknown" : "known", notes: text("notes") || null,
          ...Object.fromEntries(RIGHTS.map(([k]) => [k, f.has(k)])),
        };
        setBusy(true); setError("");
        try { await api(source ? `/sources/${source.id}` : "/sources", { method: source ? "PUT" : "POST", body }); onDone(body.name); }
        catch (x) { setError((x as ApiError).message); setBusy(false); }
      }}>
        {source && <p>Saving sends the source back for review and stops imports until it's approved again.</p>}
        <label>Name<input name="name" required maxLength={200} defaultValue={source?.name} /></label>
        <label>Type<select name="kind" required defaultValue={source?.kind ?? "venue_site"}>{SOURCE_KINDS.map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</select></label>
        <label>Licence<input name="licence" required maxLength={200} defaultValue={source?.licence} /></label>
        <label>Terms link<input name="terms_url" type="url" required defaultValue={source?.terms_url} /></label>
        <label>Date you checked the terms<input name="date_checked" type="date" required defaultValue={source?.date_checked?.slice(0, 10)} /></label>
        <label>Attribution to show<input name="attribution" required maxLength={500} defaultValue={source?.attribution} /></label>
        <fieldset>
          <legend>What the terms allow</legend>
          {RIGHTS.map(([k, label]) => <label key={k} className="check"><input type="checkbox" name={k} defaultChecked={source?.[k] === 1} />{label}</label>)}
        </fieldset>
        <label className="check"><input type="checkbox" name="unknown" defaultChecked={source?.origin === "unknown"} />We don't know where this data came from</label>
        <label>Longest we can keep it, in days (optional)<input name="max_cache_days" type="number" min={1} step={1} defaultValue={source?.max_cache_days ?? ""} /></label>
        <label>Notes (optional)<textarea name="notes" rows={2} defaultValue={source?.notes ?? ""} /></label>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? "Saving…" : "Save source"}</button></div>
      </form>
    </Dialog>
  );
}
