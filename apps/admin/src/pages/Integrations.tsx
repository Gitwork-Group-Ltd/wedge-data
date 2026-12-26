import { useState } from "react";
import { roleAtLeast } from "@hub/schema";
import { api, useLoad, type ApiError, type DataMapData, type CourseSummary, type Integration, type Me, type Platforms, type Source, type WorkItem } from "../api.js";
import { Dialog, Empty, ErrorBox, fmtTime, KeyReveal, Loaded, Tag, Title } from "../ui.js";
import { DataMap, MapLegend } from "./DataMap.js";
import { PlatformCards } from "./Platforms.js";
import { Catalogue } from "./Catalogue.js";

const KIND = { api: "API", rss: "RSS", page: "Page", push: "Sends" } as const;
const TAG = (i: Integration) => (i.roster ? "Websites" : i.mapping_json ? "Direct" : i.purpose === "compare" ? "Compare" : KIND[i.kind]);
const EVERY: [number, string][] = [[1, "Every hour"], [24, "Every day"], [168, "Every week"], [720, "Every 30 days"], [2160, "Every 90 days"]];
const often = (h: number) => EVERY.find(([n]) => n === h)?.[1] ?? `Every ${h} hours`;

const STATE = { queued: "Waiting", reading: "Reading", done: "Read", nothing: "Nothing found", failed: "Failed" } as const;

export function Integrations({ me }: { me: Me }) {
  const map = useLoad<DataMapData>("/map");
  const list = useLoad<{ integrations: Integration[] }>("/integrations");
  const platforms = useLoad<Platforms>("/platforms");
  const work = useLoad<{ items: WorkItem[] }>("/work");
  const [editing, setEditing] = useState<Integration | "new" | null>(null);
  const [key, setKey] = useState<{ name: string; token: string } | null>(null);
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const admin = roleAtLeast(me.role, "admin");
  const reload = () => Promise.all([map.reload(), list.reload(), work.reload(), platforms.reload()]);

  async function run(i: Integration, action: () => Promise<{ tone: "good" | "bad"; text: string } | null>) {
    setBusy(i.id);
    setMessage(null);
    let result: { tone: "good" | "bad"; text: string } | null;
    try { result = await action(); } catch (e) { result = { tone: "bad", text: (e as ApiError).message }; }
    await reload();
    setBusy(null);
    setMessage(result);
  }
  const toggle = (i: Integration) => run(i, async () => {
    await api(`/integrations/${i.id}/enabled`, { body: { enabled: !i.enabled } });
    return { tone: "good", text: `${i.name} is ${i.enabled ? "off. Its keys have stopped working" : "on"}.` };
  });
  const test = (i: Integration) => run(i, async () => {
    const r = await api<{ ok: boolean; detail: string; found: string[] }>(`/integrations/${i.id}/test`, { body: {} });
    return { tone: r.ok ? "good" : "bad", text: `${i.name}: ${r.detail}.${r.found.length ? ` Found: ${r.found.join(", ")}.` : ""}`.replace("..", ".") };
  });
  const collect = (i: Integration) => run(i, async () => {
    type Ran = { ok: boolean; detail: string; more?: boolean; import_id?: string };
    let r = await api<Ran>(`/integrations/${i.id}/run`, { body: {} });
    // A long list comes a page at a time, with a gap so the other end isn't hurried.
    while (r.more && i.mapping_json) { await new Promise((f) => setTimeout(f, r.ok ? 5_200 : 2_500)); r = await api<Ran>(`/integrations/${i.id}/run`, { body: {} }); }
    return { tone: r.ok ? "good" : "bad", text: `${i.name}: ${r.detail}.`.replace("..", ".") };
  });
  const issue = (i: Integration) => run(i, async () => { setKey({ name: i.name, token: (await api(`/integrations/${i.id}/key`, { body: {} })).token }); return null; });

  return (
    <>
      <Title sub="Where Wedge's data goes, what feeds it, and what we could add.">Integrations</Title>
      <div aria-live="polite">{message && <p className={`notice notice-${message.tone}`}>{message.text}</p>}</div>

      <section className="panel" aria-labelledby="goes">
        <div className="section-head"><div><h2 id="goes">Use Wedge data in</h2><p className="muted">Choose one to set it up. Each page gives the exact steps and shows when it's working.</p></div></div>
        <Loaded load={platforms}>{(d) => <PlatformCards data={d} />}</Loaded>
      </section>

      <section className="panel" aria-labelledby="conns">
        <div className="section-head">
          <div><h2 id="conns">What feeds the hub</h2><p className="muted">Web pages, feeds, APIs, and systems that send to us. Switch one off and it stops straight away.</p></div>
          <div className="head-actions">
            {list.data && <span className="muted">{list.data.integrations.filter((i) => i.enabled).length} of {list.data.integrations.length} on</span>}
            {admin && <><button onClick={() => setEditing("new")}>Add a page or feed</button><a className="button primary" href="#/integrations/new">Connect an API or file</a></>}
          </div>
        </div>
        {list.error && list.data && <ErrorBox error={list.error} retry={list.reload} />}
        <Loaded load={list}>
          {({ integrations }) => integrations.length === 0 ? <Empty title="Nothing connected yet">{admin ? "Add a web page, an RSS feed or an API, or give another system a key to send us data." : "An admin can add one."}</Empty> : (
            <ul className="cards">
              {integrations.map((i) => (
                <li key={i.id} className={i.enabled ? undefined : "is-off"}>
                  <div className="card-top">
                    <div><h3>{i.name} <span className="how">{TAG(i)}</span></h3><p className="muted">{[i.provides, i.course_name && `About ${i.course_name}`, i.kind !== "push" && i.purpose === "import" && often(i.every_hours), `Source: ${i.source_name}`].filter(Boolean).join(". ")}</p></div>
                    {admin ? <button role="switch" aria-checked={i.enabled === 1} aria-label={`${i.name} on`} className="switch" disabled={busy !== null} onClick={() => toggle(i)}><span /></button> : <span className="muted">{i.enabled ? "On" : "Off"}</span>}
                  </div>
                  <div className="card-foot">
                    <span className={`dot dot-${i.tone}`}>{i.status}</span>
                    <span className="muted">{i.last_record_at ? `Last data ${fmtTime(i.last_record_at)}` : i.last_run_at ? `Last run ${fmtTime(i.last_run_at)}` : i.last_check_at ? `Tested ${fmtTime(i.last_check_at)}` : "Not used yet"}</span>
                    {admin && (
                      <span className="card-actions">
                        {i.source_status !== "approved" && <a href="#/sources">Approve source</a>}
                        {i.kind !== "push" && i.purpose === "import" && i.enabled === 1 && <button className="link" disabled={busy !== null} onClick={() => collect(i)}>Run now<span className="visually-hidden"> {i.name}</span></button>}
                        {i.kind !== "push" ? <button className="link" disabled={busy !== null} onClick={() => test(i)}>{busy === i.id ? "Working…" : "Test"}<span className="visually-hidden"> {i.name}</span></button>
                          : <button className="link" disabled={busy !== null} onClick={() => issue(i)}>New key<span className="visually-hidden"> for {i.name}</span></button>}
                        <button className="link" onClick={() => setEditing(i)}>Edit<span className="visually-hidden"> {i.name}</span></button>
                      </span>
                    )}
                  </div>
                  {i.url && !i.roster && <p className="muted">{i.url}</p>}
                  {i.last_run_detail && <p className="muted">Last run: {i.last_run_detail}</p>}
                  {i.last_check_ok === 0 && <p className="muted">{i.last_check_detail}</p>}
                  {i.secret_set === false && <p className="muted">The secret {i.secret_name} isn't set on the Worker yet.</p>}
                </li>
              ))}
            </ul>
          )}
        </Loaded>
      </section>

      <section className="panel" aria-labelledby="fits">
        <div className="section-head">
          <div><h2 id="fits">How it fits together</h2><p className="muted">Data comes in on the left, is checked in the middle and goes out on the right. Autopilot does the checking unless you switch it off.</p></div>
          <div className="head-actions">
            {map.data && <span className="muted">Checked {new Date(map.data.checked_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span>}
            <button disabled={checking} onClick={async () => { setChecking(true); await reload(); setChecking(false); }}>{checking ? "Checking…" : "Check again"}</button>
          </div>
        </div>
        <Loaded load={map}>{(d) => <><DataMap data={d} /><MapLegend data={d} /></>}</Loaded>
      </section>

      <Catalogue />

      <section className="panel" aria-labelledby="reading">
        <div className="section-head"><div><h2 id="reading">What the AI has read</h2><p className="muted">It keeps to robots.txt, stays on the source's own site and waits between requests. The hub refuses any value it can't find on the page.</p></div></div>
        <Loaded load={work}>
          {({ items }) => items.length === 0 ? <Empty title="Nothing on the reading list">Switch a page, feed or API on, then choose Run now.</Empty> : (
            <ul className="rows">
              {items.map((w) => (
                <li key={w.id}><div>
                  {w.url.includes(".invalid/") ? <span className="row-title">{w.title}</span> : <a className="row-title" href={w.url} target="_blank" rel="noreferrer noopener">{w.title ?? w.url.replace("https://", "")}<span className="visually-hidden"> (opens in a new tab)</span></a>}
                  <span className="row-meta">{w.integration}, {fmtTime(w.updated_at)}. {w.detail}</span>
                  <Tag tone={w.state === "done" ? "good" : w.state === "failed" ? "bad" : "plain"}>{STATE[w.state]}</Tag>
                </div></li>
              ))}
            </ul>
          )}
        </Loaded>
      </section>


      {editing && <Edit item={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={async (name, push) => { setEditing(null); await reload(); setMessage({ tone: "good", text: `${name} saved and switched off. ${push ? "Switch it on, then create a key for the other system." : "Test it, then switch it on."}` }); }} />}
      {key && <KeyReveal name={key.name} token={key.token} onClose={() => setKey(null)}>It can only send data for this integration's source, and stops working when the integration is off.</KeyReveal>}
    </>
  );
}

function Edit({ item, onClose, onDone }: { item: Integration | null; onClose: () => void; onDone: (name: string, push: boolean) => void }) {
  const sources = useLoad<{ sources: Source[] }>("/sources");
  const courses = useLoad<{ courses: CourseSummary[] }>("/courses");
  const [kind, setKind] = useState(item?.kind ?? "page");
  const [roster, setRoster] = useState(item?.roster === 1);
  const [purpose, setPurpose] = useState(item?.purpose ?? "import");
  const [auth, setAuth] = useState(item?.auth_type ?? "none");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={item ? `Edit ${item.name}` : "Add integration"} onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const v = (k: string) => String(f.get(k) ?? "").trim() || undefined;
        const body = { name: v("name"), kind, roster, every_hours: Number(v("every_hours") ?? 168), course_id: v("course_id"), source_id: item?.source_id ?? v("source_id"), provides: v("provides"), purpose: v("purpose"), url: v("url"), auth_type: auth, auth_header: v("auth_header"), secret_name: v("secret_name"), ...(item?.mapping_json ? { mapping: JSON.parse(item.mapping_json) } : {}) };
        setBusy(true); setError("");
        try { await api(item ? `/integrations/${item.id}` : "/integrations", { method: item ? "PUT" : "POST", body }); onDone(body.name!, kind === "push"); }
        catch (x) { setError((x as ApiError).message); setBusy(false); }
      }}>
        {item && <p>Saving switches it off until it's tested again.</p>}
        <label>Name<input name="name" required maxLength={100} defaultValue={item?.name} /></label>
        {!item && (
          <fieldset>
            <legend>How the data arrives</legend>
            <label className="check"><input type="radio" name="how" checked={roster} onChange={() => { setKind("page"); setRoster(true); setPurpose("import"); }} />Every club's own website, from our venues list</label>
            {([["page", "Web page the agent reads"], ["rss", "RSS or Atom feed the agent follows"], ["api", "API we call"], ["push", "They send it to us, with a key"]] as const).map(([k, l]) => <label key={k} className="check"><input type="radio" name="how" checked={!roster && kind === k} onChange={() => { setKind(k); setRoster(false); setPurpose("import"); }} />{l}</label>)}
          </fieldset>
        )}
        {item ? <p className="muted">Source: {item.source_name}. To change the source or type, add a new integration.</p> : (
          <label>Source<select name="source_id" required defaultValue=""><option value="" disabled>{sources.error ? "Sources didn't load" : "Choose a source"}</option>{sources.data?.sources.map((s) => <option key={s.id} value={s.id}>{s.name}{s.review_status !== "approved" ? " (needs approval)" : ""}</option>)}</select>
            <span className="hint">Its terms decide what we can do. Not listed? <a href="#/sources">Add the source first</a>.</span></label>
        )}
        <label>What it provides (optional)<input name="provides" maxLength={200} defaultValue={item?.provides ?? ""} /></label>
        {kind !== "push" && (
          <>
            {kind === "api" && !item?.mapping_json && <label>Use<select name="purpose" value={purpose} onChange={(e) => setPurpose(e.target.value as typeof purpose)}><option value="import">Import: the agent reads it, a person reviews</option><option value="compare">Compare only, never store</option></select></label>}
            {roster ? <p>The AI looks for a scorecard on each club's site, most wanted first. It reads a few pages an hour, leaves social pages and booking systems alone, and sends what it finds to Review.</p> : <label>{kind === "rss" ? "Feed address" : kind === "page" ? "Page address" : "Address to call"}<input name="url" type="url" required pattern="https://.*" defaultValue={item?.url ?? ""} aria-describedby="url-hint" /><span className="hint" id="url-hint">Starts with https://.{kind === "page" ? " It can also follow scorecard and course links on the same site." : kind === "rss" ? " Entries on other sites are skipped." : " Leave keys out of it."}</span></label>}
            {purpose === "import" && <label>Check for changes<select key={kind + roster} name="every_hours" defaultValue={item?.every_hours ?? (roster ? 2160 : kind === "rss" ? 24 : 720)}>{EVERY.map(([h, l]) => <option key={h} value={h}>{l}</option>)}</select></label>}
            {!roster && kind !== "rss" && purpose === "import" && !item?.mapping_json && !!courses.data?.courses.length && <label>Course it's about (optional)<select name="course_id" key={courses.data ? "ready" : "wait"} defaultValue={item?.course_id ?? ""}><option value="">Let the agent say</option>{courses.data.courses.map((c) => <option key={c.id} value={c.id}>{c.name ?? "Unnamed course"}{c.venue_name ? `, ${c.venue_name}` : ""}</option>)}</select></label>}
            {kind === "api" && <label>Sign-in<select value={auth} onChange={(e) => setAuth(e.target.value as typeof auth)}><option value="none">None</option><option value="bearer">Bearer token</option><option value="header">Key in a header</option></select></label>}
            {kind === "api" && auth === "header" && <label>Header name<input name="auth_header" required defaultValue={item?.auth_header ?? "X-Api-Key"} /></label>}
            {kind === "api" && auth !== "none" && <label>Name of the Worker secret<input name="secret_name" required pattern="INTEGRATION_[A-Z0-9_]+" defaultValue={item?.secret_name ?? "INTEGRATION_"} autoComplete="off" /><span className="hint">For example INTEGRATION_ACME_KEY. Set the key itself in Cloudflare, never here.</span></label>}
          </>
        )}
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? "Saving…" : "Save integration"}</button></div>
      </form>
    </Dialog>
  );
}
