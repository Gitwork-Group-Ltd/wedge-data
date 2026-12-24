import { useMemo, useRef, useState } from "react";
import { applyMapping, applyNotes, FIELDS, NOTE_FIELDS, roleAtLeast, type Mapping, type Shape } from "@hub/schema";
import { api, useLoad, type ApiError, type Me, type Source } from "../api.js";
import { countryName, fmtDate, Loaded, plural, Title } from "../ui.js";

const REQUIRED = ["name", "country_code", "latitude", "longitude"];
const EVERY: [number, string][] = [[24, "Every day"], [168, "Every week"], [720, "Every 30 days"], [2160, "Every 90 days"]];
interface Address { source_id: string; url: string; auth_type: "none" | "bearer" | "header"; auth_header?: string; secret_name?: string }

/** Address in, matched fields out: look at what's there, check the match, connect it. */
export function ConnectNew({ me }: { me: Me }) {
  const sources = useLoad<{ sources: Source[] }>("/sources");
  const [auth, setAuth] = useState<Address["auth_type"]>("none");
  const [into, setInto] = useState<"venues" | "notes">("venues");
  const [at, setAt] = useState<Address | null>(null);
  const [shape, setShape] = useState<Shape | null>(null);
  const [map, setMap] = useState<Mapping | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ id: string; name: string; detail: string; import_id?: string } | null>(null);
  const url = useRef<HTMLInputElement>(null);
  const found = useRef<HTMLHeadingElement>(null);

  async function look(a: Address) {
    setBusy("look"); setError(""); setShape(null); setMap(null); setDone(null);
    try {
      let r: { ok: boolean; detail?: string; wait?: boolean; shape?: Shape; mapping?: Mapping | null };
      // The hub leaves a gap between requests to one site, so a second look may have to wait its turn.
      for (let go = 0; ; go++) { r = await api("/connect/look", { body: { ...a, into } }); if (!r.wait || go >= 3) break; await new Promise((f) => setTimeout(f, 2500)); }
      if (!r.ok) setError(r.detail!);
      else { setAt(a); setShape(r.shape!); setMap(r.mapping ?? null); requestAnimationFrame(() => found.current?.focus()); }
    } catch (e) { setError((e as ApiError).message); }
    setBusy("");
  }
  // The same code the import runs, on the first few records.
  const venues = useMemo(() => (map?.entity === "venue" && shape ? applyMapping(shape.sample, { ...map, list: "" }) : null), [map, shape]);
  const notes = useMemo(() => (map?.entity === "note" && shape ? applyNotes(shape.sample, { ...map, list: "" }) : null), [map, shape]);
  const tried = venues ?? notes;
  const ours = notes ? Object.entries(NOTE_FIELDS).map(([field, d]) => ({ field, ...d })) : Object.entries(FIELDS.venue).map(([field, d]) => ({ field, label: d.label, need: REQUIRED.includes(field) }));
  const missing = map ? [...(map.id ? [] : ["Their ID"]), ...ours.filter((f) => f.need && !map.fields[f.field]).map((f) => f.label)] : [];

  async function connect(name: string, every: number) {
    setBusy("save"); setError("");
    try {
      const { id } = await api("/integrations", { body: { ...at, name, kind: "api", purpose: "import", every_hours: every, provides: map!.entity === "note" ? "Notes" : "Venues", mapping: map } });
      const step = async (what: string, body: object = {}) => { for (;;) { try { const r = await api(`/integrations/${id}/${what}`, { body }); if (r.ok === false && /moment ago/.test(r.detail ?? "")) { await new Promise((f) => setTimeout(f, 2500)); continue; } return r; } catch (e) { throw e; } } };
      const test = await step("test");
      if (!test.ok) { setError(`${name} is saved but switched off: ${test.detail}.`); setBusy(""); return; }
      await step("enabled", { enabled: true });
      let r = await step("run");
      while (r.more) { setBusy(r.detail); r = await step("run"); }
      setDone({ id, name, detail: r.detail, import_id: r.import_id });
      setShape(null); setMap(null);
    } catch (e) { setError((e as ApiError).message); }
    setBusy("");
  }

  if (!roleAtLeast(me.role, "admin")) return <><Title>Connect an API or file</Title><p className="notice">An admin connects new platforms.</p></>;
  return (
    <>
      <Title sub="Venues wait for someone to check them. Notes can be searched straight away.">Connect an API or file</Title>
      <div aria-live="polite">
        {error && <p className="notice notice-bad">{error}</p>}
        {done && <p className="notice notice-good">{done.name} is connected. {done.detail}. {done.import_id ? <a href={`#/imports/${done.import_id}`}>Check the list</a> : <a href={into === "notes" ? "#/knowledge" : "#/integrations"}>{into === "notes" ? "Search the notes" : "See it under Integrations"}</a>}</p>}
      </div>
      <section className="panel" aria-labelledby="where">
        <h2 id="where">Where the data is</h2>
        <Loaded load={sources}>
          {({ sources: all }) => {
            const ready = all.filter((s) => s.review_status === "approved" && s.can_store && (into === "notes" ? s.can_use_with_ai : s.can_redistribute) && s.kind !== "osm");
            return (
              <form onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); const v = (k: string) => String(f.get(k) ?? "").trim() || undefined; void look({ source_id: v("source_id")!, url: v("url")!, auth_type: auth, auth_header: v("auth_header"), secret_name: v("secret_name") }); }}>
                <label>What it holds<select value={into} onChange={(e) => { setInto(e.target.value as typeof into); setShape(null); setMap(null); setDone(null); }}><option value="venues">Golf venues</option><option value="notes">Notes, articles or documents</option></select></label>
                <label>Whose data it is<select name="source_id" required defaultValue=""><option value="" disabled>{ready.length ? "Choose a source" : "No approved sources yet"}</option>{ready.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
                  <span className="hint">{into === "notes" ? "Only sources whose terms let us store them and use them with AI, because assistants can search them." : "Only sources whose terms let us store and publish."} Not listed? <a href="#/sources">Add or approve it first</a>.</span></label>
                <label>Address<input ref={url} name="url" type="url" required pattern="https://.*" autoComplete="off" aria-describedby="look-hint" /><span className="hint" id="look-hint">{into === "notes" ? "An RSS feed, or the API address that returns the list. Leave keys out." : "The address that returns the list, or the API's OpenAPI file if you don't know it. Leave keys out."}</span></label>
                <label>Sign-in<select value={auth} onChange={(e) => setAuth(e.target.value as typeof auth)}><option value="none">None</option><option value="bearer">Bearer token</option><option value="header">Key in a header</option></select></label>
                {auth === "header" && <label>Header name<input name="auth_header" required defaultValue="X-Api-Key" /></label>}
                {auth !== "none" && <label>Name of the Worker secret<input name="secret_name" required pattern="INTEGRATION_[A-Z0-9_]+" defaultValue="INTEGRATION_" autoComplete="off" /><span className="hint">For example INTEGRATION_ACME_KEY. Set the key itself in Cloudflare, never here.</span></label>}
                <div className="actions"><button className={map ? undefined : "primary"} disabled={busy !== ""}>{busy === "look" ? "Looking…" : "See what's there"}</button></div>
              </form>
            );
          }}
        </Loaded>
      </section>

      {shape && (
        <section className="panel" aria-labelledby="found">
          <h2 id="found" ref={found} tabIndex={-1}>What's there</h2>
          <p>{shape.detail}{shape.detail.endsWith(".") ? "" : "."}</p>
          {!map && (shape.kind === "feed" || shape.kind === "page") && <p><a href="#/integrations">Add it under Integrations</a>, where the agent reads it.</p>}
          {shape.kind === "endpoints" && <ul className="rows">{shape.endpoints.map((e) => <li key={e.url}><div><span className="row-title">{e.summary}</span><span className="row-meta">{e.url}</span><button className="row-end" disabled={busy !== ""} onClick={() => { if (url.current) url.current.value = e.url; void look({ ...at!, url: e.url }); }}>Use this<span className="visually-hidden">: {e.summary}</span></button></div></li>)}</ul>}
        </section>
      )}

      {shape && map && tried && (
        <form className="stacked" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void connect(String(f.get("name")).trim(), Number(f.get("every"))); }}>
          <section className="panel" aria-labelledby="match">
            <div className="section-head"><div><h2 id="match">Match the fields</h2><p className="muted">The hub has had a go. Check each one against the example.</p></div></div>
            <div className="fields">
              <FieldPick label="Their ID" need shape={shape} value={map.id} onChange={(id) => setMap({ ...map, id })} />
              {ours.map(({ field, label, need }) => {
                const pick = map.fields[field];
                const set = (p: Mapping["fields"][string] | null) => { const { [field]: _old, ...rest } = map.fields; setMap({ ...map, fields: p ? { ...rest, [field]: p } : rest }); };
                return <FieldPick key={field} label={label} need={need} shape={shape} value={pick && "from" in pick ? pick.from : ""} onChange={(v) => set(v ? { from: v } : null)}
                  country={field === "country_code" ? { value: pick && "is" in pick ? String(pick.is) : "", onChange: (v) => set(v ? { is: v } : null) } : undefined} />;
              })}
            </div>
          </section>
          <section className="panel" aria-labelledby="look">
            <div className="section-head"><div><h2 id="look">How it will look</h2><p className="muted" role="status">{missing.length ? `Still to match: ${missing.join(", ")}.` : `${tried.rows.length} of the first ${plural(tried.total, "record")} can be used.${tried.skipped.length ? ` The rest have ${[...new Set(tried.skipped.map((s) => s.why))].join(", ")}.` : ""}`}</p></div></div>
            {notes && notes.rows.length > 0 && <ul className="rows">{notes.rows.slice(0, 5).map((n) => <li key={n.id}><div><span className="row-title">{n.title}</span><span className="row-meta">{n.date ? `${fmtDate(n.date)}. ` : ""}{n.body.slice(0, 160)}{n.body.length > 160 ? "…" : ""}</span></div></li>)}</ul>}
            {venues && venues.rows.length > 0 && <div className="table-wrap"><table className="stack">
              <thead><tr><th scope="col">Venue</th><th scope="col">Where</th><th scope="col">Location</th><th scope="col">Website</th></tr></thead>
              <tbody>{venues.rows.slice(0, 5).map(({ id, values: v }) => (
                <tr key={id.value}><th scope="row">{v.name}</th><td data-label="Where">{[v.locality, v.region, v.country_code && countryName(String(v.country_code))].filter(Boolean).join(", ")}</td><td data-label="Location">{Number(v.latitude).toFixed(4)}, {Number(v.longitude).toFixed(4)}</td><td data-label="Website">{v.website ? String(v.website).replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/, "") : <span className="muted">Not set</span>}</td></tr>
              ))}</tbody>
            </table></div>}
            <label>Name<input name="name" required maxLength={100} defaultValue={sources.data?.sources.find((s) => s.id === at?.source_id)?.name ?? ""} /></label>
            <label>Check for changes<select name="every" defaultValue={168}>{EVERY.map(([h, l]) => <option key={h} value={h}>{l}</option>)}</select></label>
            <p className="muted">{notes ? "Later runs add new notes and update changed ones. A note deleted there stays here." : "Later runs send only what's new or different. They fill gaps and update this source's own values, and never overwrite another source's."}</p>
            <div className="actions"><span role="status" className="muted">{busy && busy !== "save" && busy !== "look" ? busy : ""}</span><button className="primary" disabled={busy !== "" || missing.length > 0 || !tried.rows.length}>{busy && busy !== "look" ? "Connecting…" : "Connect"}</button></div>
          </section>
        </form>
      )}
    </>
  );
}

function FieldPick({ label, need, shape, value, onChange, country }: { label: string; need?: boolean; shape: Shape; value: string; onChange: (v: string) => void; country?: { value: string; onChange: (v: string) => void } }) {
  const [fixed, setFixed] = useState(!!country?.value);
  const example = shape.fields.find((f) => f.path === value)?.example;
  return (
    <div>
      <label>{label}{need && " (needed)"}
        <select value={fixed ? "=" : value} onChange={(e) => { const v = e.target.value; setFixed(v === "="); if (v === "=") country!.onChange("GB"); else onChange(v); }}>
          <option value="">{need ? "Choose a field" : "Leave out"}</option>
          {country && <option value="=">The same for every record</option>}
          {shape.fields.map((f) => <option key={f.path} value={f.path}>{f.path}</option>)}
        </select></label>
      {fixed && country ? <label>Country code<input value={country.value} maxLength={2} pattern="[A-Za-z]{2}" required onChange={(e) => country.onChange(e.target.value.toUpperCase())} /></label> : value && <p className="muted wrap">{example ? `Such as ${example}` : "Empty in the first records"}</p>}
    </div>
  );
}
