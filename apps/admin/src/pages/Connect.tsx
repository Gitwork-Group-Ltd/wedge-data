import { useState, type ReactNode } from "react";
import { roleAtLeast } from "@hub/schema";
import { api, useLoad, type ApiError, type Hook, type Me } from "../api.js";
import { Dialog, Empty, fmtTime, KeyReveal, Loaded, Snippet, Tag, Title } from "../ui.js";

const ROOT: Record<string, string> = { venue: "Venues", course: "Courses", equipment: "Equipment" };
type Ask = { name: string; scope: "read_api" | "intake"; notes?: boolean; shelf?: string; says: string };

/** Joining the hub to everything else: a few lines to copy for each platform, and who gets told about changes. */
export function Connect({ me }: { me: Me }) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [made, setMade] = useState<{ name: string; token: string; says: string } | null>(null);
  const admin = roleAtLeast(me.role, "admin");
  const at = location.origin;
  const key = (label: string, a: Ask) => (admin ? <button onClick={() => setAsk(a)}>{label}</button> : <p className="muted">An admin creates the key.</p>);
  const golf = "It can read approved golf data and nothing else.";
  return (
    <>
      <Title sub="Bring data in, and feed the app, Foundry, assistants and anything else.">Connect</Title>

      <section className="panel" aria-labelledby="in">
        <div className="section-head">
          <div><h2 id="in">Bring data in</h2><p className="muted">Give it an address. The hub works out what's there, matches the fields and keeps it up to date. No AI and no code.</p></div>
          {admin && <div className="head-actions"><a className="button primary" href="#/connect/new">Connect an API or file</a></div>}
        </div>
        <p>Venues come from JSON, CSV or GeoJSON, page by page, or from an OpenAPI address. Notes and articles come from RSS or any API that lists them, WordPress included. Web pages go to the AI agent, under <a href="#/integrations">Integrations</a>.</p>
        <Recipe title="Wedge's older notes" gives="Carry over what's still kept in Foundry">
          <p>For now, some of Wedge's own wiki pages and meeting notes live in Foundry. This key lets them be copied here until they're written in the hub or somewhere of Wedge's. Remove it when that's done.</p>
          <Snippet label="Notes request">{`POST ${at}/intake/notes\nAuthorization: Bearer YOUR_KEY\nContent-Type: application/json\n\n{ "notes": [{\n  "id": "foundry:wiki:PAGE_ID",\n  "title": "Page title",\n  "body": "The text",\n  "url": "https://...",\n  "date": "2026-12-23"\n}] }`}</Snippet>
          {key("Create a key for notes", { name: "Older Wedge notes", scope: "intake", shelf: "foundry", says: "It can add Wedge's notes from Foundry. It can't read anything." })}
        </Recipe>
      </section>

      <section className="panel" aria-labelledby="out">
        <div className="section-head"><div><h2 id="out">Use the hub somewhere else</h2><p className="muted">Pick where. Give each one its own key, so you can cut one off without touching the rest.</p></div></div>
        <Recipe title="Foundry" gives="Takes its golf data from the hub">
          <p>Foundry is Gitwork's own product. It reads golf data from here and is never a source of it. Create a key, then add these as Actions secrets in Foundry's GitHub repository. Its next deploy picks them up.</p>
          <Snippet label="Foundry settings">{`WEDGE_COURSE_API_URL=${at}/foundry\nWEDGE_COURSE_API_USER=foundry\nWEDGE_COURSE_API_PASSWORD=YOUR_KEY`}</Snippet>
          <p>The console then shows the hub's counts, countries and imports.</p>
          {key("Create Foundry's key", { name: "Foundry", scope: "read_api", says: golf })}
        </Recipe>
        <Recipe title="Claude, Cursor and other assistants" gives="Ask questions of the golf data and notes">
          <ol>
            <li>In Claude, open Settings, then Connectors, and add a custom connector. Other assistants call it an MCP server.</li>
            <li>Paste this address.</li>
            <li>Sign in when it asks, then choose Allow.</li>
          </ol>
          <Snippet label="Address for assistants">{`${at}/mcp`}</Snippet>
          <p>Each person signs in as themselves, so there's no key to share. It can look things up and never change them.</p>
          <h3>Where nobody can sign in</h3>
          <p>For something that runs on its own, use a key instead. In Claude Code, run this once.</p>
          <Snippet label="Claude Code command">{`claude mcp add --transport http wedge ${at}/mcp --header "Authorization: Bearer YOUR_KEY"`}</Snippet>
          <p>Most others take this in their settings.</p>
          <Snippet label="MCP settings">{JSON.stringify({ mcpServers: { wedge: { type: "http", url: `${at}/mcp`, headers: { Authorization: "Bearer YOUR_KEY" } } } }, null, 2)}</Snippet>
          {key("Create an assistant's key", { name: "Assistant", scope: "read_api", notes: true, says: "It can look things up and change nothing." })}
        </Recipe>
        <Recipe title="The Wedge app and your own code" gives="Load everything once, then follow changes">
          <p>Page through the export, then ask for what changed since. Everything it serves is listed under <a href="#/api">Data API</a>.</p>
          <Snippet label="API requests">{`curl -H "Authorization: Bearer YOUR_KEY" "${at}/v1/venues?country=GB"\ncurl -H "Authorization: Bearer YOUR_KEY" "${at}/v1/changes?since=2026-12-01"`}</Snippet>
          <p>To send in courses golfers have asked for, use a key for sending and give running totals. Only the name, country and total are kept.</p>
          <Snippet label="Course requests">{`POST ${at}/intake/course-requests\n\n{ "requests": [{ "name": "Course name", "country": "GB", "count": 12 }] }`}</Snippet>
          <h3>Match your clubs to ours</h3>
          <p>Send your own list, up to 50 at a time, and get Wedge IDs back. Where it isn't sure, it says so and lists the likely ones. Nothing you send is kept.</p>
          <Snippet label="Matching request">{`POST ${at}/v1/match\nAuthorization: Bearer YOUR_KEY\nContent-Type: application/json\n\n{ "places": [{ "ref": "YOUR_ID", "name": "Club name", "latitude": 56.34, "longitude": -2.8 }] }`}</Snippet>
          <h3>Send scorecards from the app</h3>
          <p>One card at a time: the club, the course and the numbers printed on it. Scores and names are never read. If 40 golfers send the same card, you check it once and see the count.</p>
          <Snippet label="Scorecard">{`POST ${at}/intake/scorecards\nAuthorization: Bearer YOUR_KEY\nContent-Type: application/json\n\n{ "venue_id": "WEDGE_ID", "course": "Course name", "unit": "yards",\n  "contributor": "ANYTHING_THAT_STAYS_THE_SAME_FOR_ONE_GOLFER",\n  "tees": [{ "name": "White", "holes": [\n    { "hole": 1, "par": 4, "stroke_index": 7, "length": 385 }\n  ] }] }`}</Snippet>
          <p>Send every hole. The key comes from <a href="#/integrations">Integrations</a>: add one that sends data to us, then create its key. It works once the source behind it is approved, which needs app terms that let Wedge use golfers' scorecards.</p>
          <h3>For developers</h3>
          <p>Whoever is wiring up a platform, or an AI doing it for them, can work from two files: <a href="/v1/openapi.json">reading data</a> and <a href="/intake/openapi.json">sending it in</a>.</p>
          <div className="actions-inline">{key("Create an app key", { name: "Wedge app", scope: "read_api", says: golf })}{admin && key("Create a key for sending", { name: "Wedge app requests", scope: "intake", says: "It can send course requests. It can't read anything." })}</div>
        </Recipe>
        <Recipe title="Zapier, Make and n8n" gives="Start a workflow when something is published">
          <ol>
            <li>In Zapier, start with Webhooks and choose Catch Hook. In Make or n8n, add a webhook trigger.</li>
            <li>Copy the address it gives you.</li>
            <li>Add it below under <a href="#/connect" onClick={(e) => { e.preventDefault(); document.getElementById("told")?.scrollIntoView(); }}>Tell other platforms</a>, choose "Data", then send a test.</li>
          </ol>
        </Recipe>
        <Recipe title="Slack" gives="A message when something is published">
          <ol>
            <li>In Slack, create an incoming webhook for the channel you want.</li>
            <li>Add its address below and choose "A Slack message".</li>
          </ol>
        </Recipe>
        <Recipe title="Google Sheets" gives="A sheet that fills itself">
          <p>In the sheet, open Extensions, then Apps Script. Paste this, save it, then put <code>=WEDGE("GB")</code> in a cell.</p>
          <Snippet label="Apps Script">{`function WEDGE(country) {\n  const key = PropertiesService.getScriptProperties().getProperty('WEDGE_KEY');\n  let rows = [['Name', 'Town', 'Country', 'Latitude', 'Longitude', 'Wedge ID']], next = '';\n  do {\n    const r = UrlFetchApp.fetch('${at}/v1/venues?limit=200&country=' + country + '&cursor=' + next, { headers: { Authorization: 'Bearer ' + key } });\n    const page = JSON.parse(r.getContentText());\n    rows = rows.concat(page.data.map(v => [v.name, v.locality, v.country_code, v.latitude, v.longitude, v.id]));\n    next = page.next_cursor;\n  } while (next);\n  return rows;\n}`}</Snippet>
          <p>Keep the key out of the sheet: add it under Project Settings, Script Properties, as WEDGE_KEY.</p>
          {key("Create a key for Sheets", { name: "Google Sheets", scope: "read_api", says: golf })}
        </Recipe>
      </section>

      <Hooks admin={admin} />

      {ask && <NewKey ask={ask} onClose={() => setAsk(null)} onMade={(m) => { setAsk(null); setMade(m); }} />}
      {made && <KeyReveal name={made.name} token={made.token} onClose={() => setMade(null)}>{made.says}</KeyReveal>}
    </>
  );
}

function Recipe({ title, gives, children }: { title: string; gives: string; children: ReactNode }) {
  return <details className="recipe" name="recipe"><summary>{title}<span className="muted">{gives}</span></summary><div>{children}</div></details>;
}

function NewKey({ ask, onClose, onMade }: { ask: Ask; onClose: () => void; onMade: (m: { name: string; token: string; says: string }) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title="Create a key" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const name = String(f.get("name")).trim();
        const notes = f.get("notes") === "on";
        setBusy(true); setError("");
        try { onMade({ name, token: (await api("/tokens", { body: { name, scope: ask.scope, notes, ...(ask.shelf ? { shelf: ask.shelf } : {}) } })).token, says: `${ask.says}${notes ? " That includes Wedge's notes, so give it only to people who may read them." : ""}` }); }
        catch (x) { setError((x as ApiError).message); setBusy(false); }
      }}>
        <label>What will use it<input name="name" required maxLength={100} defaultValue={ask.name} /></label>
        {ask.notes && <label className="check"><input type="checkbox" name="notes" />Let it search Wedge's notes too</label>}
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? "Creating…" : "Create key"}</button></div>
      </form>
    </Dialog>
  );
}

function Hooks({ admin }: { admin: boolean }) {
  const load = useLoad<{ hooks: Hook[]; signing: boolean }>("/hooks");
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Hook | null>(null);
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState<{ name: string; token: string } | null>(null);
  const [message, setMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const act = async (h: Hook, what: "test" | "enabled" | "key") => {
    setBusy(true); setMessage(null);
    try {
      const r = await api<{ ok?: boolean; detail?: string; signing_key?: string }>(`/hooks/${h.id}/${what}`, { body: what === "enabled" ? { enabled: !h.enabled } : {} });
      if (what === "key") setSecret({ name: h.name, token: r.signing_key! });
      else setMessage(what === "test" ? { tone: r.ok ? "good" : "bad", text: `${h.name}: ${r.detail}.` } : { tone: "good", text: `${h.name} is ${h.enabled ? "off. It carries on from the same place when you switch it back on" : "on. It hears about anything new within 15 minutes"}.` });
    } catch (e) { setMessage({ tone: "bad", text: (e as ApiError).message }); }
    await load.reload(); setBusy(false);
  };
  return (
    <section className="panel" aria-labelledby="told">
      <div className="section-head">
        <div><h2 id="told">Tell other platforms</h2><p className="muted">Each one hears what was published and where to read it, within 15 minutes. If it's down, the hub tries again until it gets through.</p></div>
        {admin && <div className="head-actions"><button onClick={() => { setMessage(null); setAdding(true); }}>Add a platform</button></div>}
      </div>
      <div aria-live="polite">{message && <p className={`notice notice-${message.tone}`}>{message.text}</p>}</div>
      <Loaded load={load}>
        {({ hooks }) => hooks.length === 0 ? <Empty title="Nobody is told yet">Add Foundry, Slack, Zapier or your own address.</Empty> : (
          <ul className="cards">
            {hooks.map((h) => (
              <li key={h.id} className={h.enabled ? undefined : "is-off"}>
                <div className="card-top">
                  <div><h3>{h.name} <span className="how">{h.style === "slack" ? "Slack" : "Data"}</span></h3><p className="muted">{h.site}. {h.roots.map((r) => ROOT[r]).join(", ")}.</p></div>
                  {admin ? <button role="switch" aria-checked={h.enabled === 1} aria-label={`${h.name} on`} className="switch" disabled={busy} onClick={() => act(h, "enabled")}><span /></button> : <span className="muted">{h.enabled ? "On" : "Off"}</span>}
                </div>
                <div className="card-foot">
                  <Tag tone={h.last_ok === 1 ? "good" : h.last_ok === 0 ? "bad" : "plain"}>{h.last_ok === 1 ? "Working" : h.last_ok === 0 ? "Not getting through" : "Not tested"}</Tag>
                  <span className="muted">{h.sent.toLocaleString("en-GB")} sent{h.last_at ? `, last tried ${fmtTime(h.last_at)}` : ""}</span>
                  {admin && <span className="card-actions">
                    <button className="link" disabled={busy} onClick={() => act(h, "test")}>Send test<span className="visually-hidden"> to {h.name}</span></button>
                    {h.style === "events" && <button className="link" disabled={busy} onClick={() => act(h, "key")}>New signing key<span className="visually-hidden"> for {h.name}</span></button>}
                    <button className="link" disabled={busy} onClick={() => { setMessage(null); setRemoving(h); }}>Remove<span className="visually-hidden"> {h.name}</span></button>
                  </span>}
                </div>
                {h.last_detail && <p className="muted">{h.last_detail}</p>}
              </li>
            ))}
          </ul>
        )}
      </Loaded>
      {adding && <AddHook onClose={() => setAdding(false)} onDone={async (name, token) => { setAdding(false); await load.reload(); setMessage({ tone: "good", text: `${name} added and switched off. Send a test, then switch it on.` }); if (token) setSecret({ name, token }); }} />}
      {removing && (
        <Dialog title={`Remove ${removing.name}?`} onClose={() => setRemoving(null)}>
          <p>It stops hearing from the hub, and its signing key stops working.</p>
          <div className="actions"><button onClick={() => setRemoving(null)}>Cancel</button><button className="danger" onClick={async () => { try { await api(`/hooks/${removing.id}`, { method: "DELETE" }); setMessage({ tone: "good", text: `${removing.name} removed.` }); } catch (e) { setMessage({ tone: "bad", text: (e as ApiError).message }); } setRemoving(null); await load.reload(); }}>Remove</button></div>
        </Dialog>
      )}
      {secret && <KeyReveal name={secret.name} token={secret.token} onClose={() => setSecret(null)}>Give it to the other platform so it can check a message really came from here. It follows the Standard Webhooks format.</KeyReveal>}
    </section>
  );
}

function AddHook({ onClose, onDone }: { onClose: () => void; onDone: (name: string, token: string | null) => void }) {
  const [style, setStyle] = useState<"events" | "slack">("events");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title="Add a platform" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const name = String(f.get("name")).trim();
        const roots = f.getAll("roots");
        if (!roots.length) { setError("Choose at least one thing to tell it about."); return; }
        setBusy(true); setError("");
        try { onDone(name, (await api("/hooks", { body: { name, url: String(f.get("url")).trim(), style, roots } })).signing_key); } catch (x) { setError((x as ApiError).message); setBusy(false); }
      }}>
        <label>Name<input name="name" required maxLength={100} /></label>
        <label>Address to send to<input name="url" type="url" required pattern="https://.*" autoComplete="off" aria-describedby="hook-hint" /><span className="hint" id="hook-hint">Starts with https://. Treated as private: only the site's name is shown afterwards.</span></label>
        <fieldset><legend>What to send</legend>
          <label className="check"><input type="radio" name="style" checked={style === "events"} onChange={() => setStyle("events")} />Data, for a system to read</label>
          <label className="check"><input type="radio" name="style" checked={style === "slack"} onChange={() => setStyle("slack")} />A Slack message</label>
        </fieldset>
        <fieldset><legend>Tell it about</legend>{Object.entries(ROOT).map(([k, l]) => <label key={k} className="check"><input type="checkbox" name="roots" value={k} defaultChecked />{l}</label>)}</fieldset>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? "Adding…" : "Add platform"}</button></div>
      </form>
    </Dialog>
  );
}
