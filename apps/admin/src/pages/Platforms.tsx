import { useEffect, useState, type ReactNode } from "react";
import { roleAtLeast } from "@hub/schema";
import { api, useLoad, type ApiError, type ApiKey, type Me, type Platforms } from "../api.js";
import { Dialog, fmtDate, fmtTime, Icon, Loaded, Snippet, Tag, Title, type IconName } from "../ui.js";
import { Hooks } from "./Hooks.js";

type Key = { label: string; name: string; scope: "read_api" | "intake"; says: string; notes?: boolean; shelf?: string };
interface Step { title: string; text?: ReactNode; snippet?: { label: string; code: (at: string, key: string) => string }; after?: ReactNode }
export interface Platform { id: string; name: string; icon: IconName; gives: string; intro: string; key?: Key; hook?: "events" | "slack"; steps: Step[]; more?: { title: string; steps: Step[] } }

const GOLF = "It can read approved golf data and nothing else.";

/** Everywhere Wedge's data can go. Each has a page that takes someone from nothing to working. */
export const PLATFORMS: Platform[] = [
  {
    id: "app", name: "Wedge app", icon: "golf-hole", gives: "Clubs, courses and equipment for golfers",
    intro: "The app's server keeps its own copy and tops it up once a day. That's quicker for golfers, and the app carries on if the hub is ever down.",
    key: { label: "Create the app's key", name: "Wedge app", scope: "read_api", says: GOLF },
    steps: [
      { title: "Load every club once", text: "Ask for a page at a time. Each reply has a next_cursor: send it back to get the next page, until it's empty. Every club comes with its Wedge ID, so store that.", snippet: { label: "Load every club", code: (at, key) => `curl -H "Authorization: Bearer ${key}" \\\n  "${at}/v1/export/venues?limit=200&cursor="` } },
      { title: "Then ask what's changed, once a day", text: "Use the date of the last check. For each ID that comes back, fetch that club again.", snippet: { label: "Ask what's changed", code: (at, key) => `curl -H "Authorization: Bearer ${key}" \\\n  "${at}/v1/changes?since=2026-12-24"\n\ncurl -H "Authorization: Bearer ${key}" \\\n  "${at}/v1/venues/WEDGE_ID"` } },
      { title: "Keep two things in mind", text: <>Keep the key on the server, never inside the app on someone's phone. And don't call the hub each time a golfer opens a page: it runs on a free daily allowance that everything shares, and each key is held to 60 requests a minute.</> },
    ],
    more: { title: "Send things back from the app", steps: [
      { title: "Match the clubs you already have", text: "Send your own list, up to 50 at a time, and get Wedge IDs back. Where it isn't sure, it says so and lists the likely ones. Nothing you send is kept.", snippet: { label: "Match clubs", code: (at, key) => `POST ${at}/v1/match\nAuthorization: Bearer ${key}\nContent-Type: application/json\n\n{ "places": [{ "ref": "YOUR_ID", "name": "Club name", "latitude": 56.34, "longitude": -2.8 }] }` } },
      { title: "Courses golfers ask for", text: <>Send running totals. Only the name, country and total are kept. This needs a key for sending, from <a href="#/integrations/code">Your own code</a>.</>, snippet: { label: "Course requests", code: (at) => `POST ${at}/intake/course-requests\nAuthorization: Bearer YOUR_SENDING_KEY\nContent-Type: application/json\n\n{ "requests": [{ "name": "Course name", "country": "GB", "count": 12 }] }` } },
      { title: "Scorecards golfers fill in", text: <>One card at a time: the club, the course and the numbers printed on it. Scores and names are never read. The app's terms have to let Wedge use golfers' cards first. Then add a connection that sends to us on the <a href="#/integrations">Integrations</a> page, which has its own key.</>, snippet: { label: "Scorecard", code: (at) => `POST ${at}/intake/scorecards\nAuthorization: Bearer YOUR_SENDING_KEY\nContent-Type: application/json\n\n{ "venue_id": "WEDGE_ID", "course": "Course name", "unit": "yards",\n  "contributor": "ANYTHING_THAT_STAYS_THE_SAME_FOR_ONE_GOLFER",\n  "tees": [{ "name": "White", "holes": [\n    { "hole": 1, "par": 4, "stroke_index": 7, "length": 385 }\n  ] }] }` } },
    ] },
  },
  {
    id: "foundry", name: "Foundry", icon: "dashboard", gives: "Its golf console, fed by the hub",
    intro: "Foundry reads its golf data from here and is never a source of it.",
    key: { label: "Create Foundry's key", name: "Foundry", scope: "read_api", says: GOLF },
    steps: [
      { title: "Add the settings to Foundry", text: "In Foundry's GitHub repository, open Settings, then Secrets and variables, then Actions. Add each of these as a secret.", snippet: { label: "Foundry settings", code: (at, key) => `WEDGE_COURSE_API_URL=${at}/foundry\nWEDGE_COURSE_API_USER=foundry\nWEDGE_COURSE_API_PASSWORD=${key}` } },
      { title: "Deploy Foundry", text: "The next deploy picks them up. Its golf console then shows the hub's counts, countries and imports." },
    ],
  },
  {
    id: "assistants", name: "Claude and other assistants", icon: "search", gives: "Questions answered from the data and notes",
    intro: "Each person signs in as themselves, so there's no key to share. Assistants can look things up and never change them.",
    steps: [
      { title: "Add a connector", text: "In Claude, open Settings, then Connectors, and add a custom connector. Other assistants call it an MCP server. Paste this address.", snippet: { label: "Address for assistants", code: (at) => `${at}/mcp` } },
      { title: "Sign in and allow it", text: "It opens the hub's sign-in page, then asks whether the assistant may connect. Choose Allow." },
    ],
    more: { title: "For something that runs without a person", steps: [
      { title: "Use a key in Claude Code", snippet: { label: "Claude Code command", code: (at, key) => `claude mcp add --transport http wedge ${at}/mcp --header "Authorization: Bearer ${key}"` }, text: "Create a key below, then run this once." },
      { title: "Or in another assistant's settings", snippet: { label: "MCP settings", code: (at, key) => JSON.stringify({ mcpServers: { wedge: { type: "http", url: `${at}/mcp`, headers: { Authorization: `Bearer ${key}` } } } }, null, 2) } },
    ] },
    key: { label: "Create an assistant's key", name: "Assistant", scope: "read_api", notes: true, says: "It can look things up and change nothing." },
  },
  {
    id: "sheets", name: "Google Sheets", icon: "document", gives: "A sheet that fills itself",
    intro: "Type a country code and the sheet lists every club there.",
    key: { label: "Create the sheet's key", name: "Google Sheets", scope: "read_api", says: GOLF },
    steps: [
      { title: "Add the script", text: "In the sheet, open Extensions, then Apps Script. Paste this in and save it.", snippet: { label: "Apps Script", code: (at) => `function WEDGE(country) {\n  const key = PropertiesService.getScriptProperties().getProperty('WEDGE_KEY');\n  let rows = [['Name', 'Town', 'Country', 'Latitude', 'Longitude', 'Wedge ID']], next = '';\n  do {\n    const r = UrlFetchApp.fetch('${at}/v1/venues?limit=200&country=' + country + '&cursor=' + next, { headers: { Authorization: 'Bearer ' + key } });\n    const page = JSON.parse(r.getContentText());\n    rows = rows.concat(page.data.map(v => [v.name, v.locality, v.country_code, v.latitude, v.longitude, v.id]));\n    next = page.next_cursor;\n  } while (next);\n  return rows;\n}` } },
      { title: "Add the key", text: "Still in Apps Script, open Project Settings, then Script Properties. Add one called WEDGE_KEY with the key as its value. That keeps it out of the sheet." },
      { title: "Use it", text: <>In any cell, type <code>=WEDGE("GB")</code>. Try a smaller country first: a big one takes a while.</> },
    ],
  },
  {
    id: "slack", name: "Slack", icon: "groups", gives: "A message when something is published", hook: "slack",
    intro: "Posts to a channel when clubs, courses or equipment go live. It checks every 15 minutes.",
    steps: [{ title: "Get an address from Slack", text: "In Slack, create an incoming webhook for the channel you want, and copy its address." }, { title: "Add it below", text: "Send a test, then switch it on." }],
  },
  {
    id: "automations", name: "Zapier, Make and n8n", icon: "subscribe", gives: "Starts a workflow when something is published", hook: "events",
    intro: "Each message says what was published and where to read it. It never carries the data itself.",
    steps: [{ title: "Get an address", text: "In Zapier, start with Webhooks and choose Catch Hook. In Make or n8n, add a webhook trigger. Copy the address it gives you." }, { title: "Add it below", text: "Send a test, then switch it on. To read what was published, the workflow also needs a key from Your own code." }],
  },
  {
    id: "code", name: "Your own code", icon: "globe", gives: "Anything else, through the Data API", hook: "events",
    intro: "For a website, a report or another product.",
    key: { label: "Create a key", name: "My platform", scope: "read_api", says: GOLF },
    steps: [
      { title: "Make a first request", text: <>Everything it serves is listed under <a href="#/api">Data API</a>. Each key is held to 60 requests a minute.</>, snippet: { label: "First request", code: (at, key) => `curl -H "Authorization: Bearer ${key}" "${at}/v1/venues?country=GB"` } },
      { title: "Hand it to a developer, or an AI", text: <>These two files describe every call: <a href="/v1/openapi.json" target="_blank" rel="noreferrer">reading data<span className="visually-hidden"> (opens in a new tab)</span></a> and <a href="/intake/openapi.json" target="_blank" rel="noreferrer">sending it in<span className="visually-hidden"> (opens in a new tab)</span></a>.</> },
    ],
  },
];

/** The other keys a platform can have, beside the one that reads. */
const SENDING: Record<string, Key> = {
  code: { label: "Create a key for sending", name: "Course requests", scope: "intake", says: "It can send course requests. It can't read anything." },
  foundry: { label: "Create a key for old notes", name: "Older Wedge notes", scope: "intake", shelf: "foundry", says: "It can add Wedge's notes from Foundry. It can't read anything." },
};

export type Standing = { tone: "on" | "partly" | "off"; says: string };
export function standingOf(p: Platform, d: Platforms): Standing {
  const k = d.keys.find((x) => x.platform === p.id), h = p.hook && p.id !== "code" ? d.hooks.find((x) => x.style === p.hook) : undefined;
  if (h?.failing) return { tone: "partly", says: "Not getting through" };
  if (h?.on) return { tone: h.last_at ? "on" : "partly", says: h.last_at ? `Working, last told ${fmtTime(h.last_at)}` : "On, nothing sent yet" };
  if (k?.last_used_at) return { tone: "on", says: `Connected, last used ${fmtDate(k.last_used_at)}` };
  if (k) return { tone: "partly", says: "Key made, not used yet" };
  return { tone: "off", says: "Not connected" };
}

/** Where Wedge's data goes, and whether each one is working. */
export function PlatformCards({ data }: { data: Platforms }) {
  return (
    <ul className="cards">
      {PLATFORMS.map((p) => {
        const s = standingOf(p, data);
        return (
          <li key={p.id} className="platform">
            <span className="tile"><Icon name={p.icon} /></span>
            <div><h3><a href={`#/integrations/${p.id}`}>{p.name}</a></h3><p className="muted">{p.gives}</p><p className={`dot dot-${s.tone}`}>{s.says}</p></div>
          </li>
        );
      })}
    </ul>
  );
}

const HELD = "YOUR_KEY";
/** Everything on the page as plain text, for whoever is doing the work. The key is never in it. */
function handover(p: Platform, at: string): string {
  const plain = (n: ReactNode): string => (typeof n === "string" ? n : Array.isArray(n) ? n.map(plain).join("") : n && typeof n === "object" && "props" in n ? ((n.props as { className?: string }).className === "visually-hidden" ? "" : plain((n.props as { children?: ReactNode }).children)) : "");
  const list = (l: Step[]) => l.map((s, i) => [`${i + 1}. ${s.title}`, plain(s.text), s.snippet?.code(at, HELD)].filter(Boolean).join("\n\n")).join("\n\n");
  return [`Connecting ${p.name} to the Wedge Data Hub`, p.intro, list(p.steps), p.more && `${p.more.title}\n\n${list(p.more.steps)}`, p.key && `Replace ${HELD} with the key you're given. Keep it out of code, and send it separately from these notes.`, `Every call: ${at}/v1/openapi.json`].filter(Boolean).join("\n\n");
}

export function PlatformPage({ platform: p, me }: { platform: Platform; me: Me }) {
  const admin = roleAtLeast(me.role, "admin"), at = location.origin;
  const [ask, setAsk] = useState<Key | null>(null);
  const [made, setMade] = useState<{ id: string; token: string; says: string; reads: boolean } | null>(null);
  const [said, setSaid] = useState("");
  const [version, setVersion] = useState(0);
  // Only a key that reads goes into the examples. One for sending is shown on its own.
  const key = made?.reads ? made.token : HELD;
  const steps = (l: Step[]) => l.map((s) => (
    <li key={s.title}><h3>{s.title}</h3>{s.text && <p>{s.text}</p>}{s.snippet && <Snippet label={s.snippet.label}>{s.snippet.code(at, key)}</Snippet>}</li>
  ));
  const makeKey = p.key && (
    <li key="key"><h3>Create a key</h3>
      {made ? <Made made={made} name={p.name} onUsed={() => setVersion((v) => v + 1)} />
        : <><p>{p.key.says} Give each platform its own, so you can cut one off without touching the rest.</p>{admin ? <div className="actions-inline"><button className="primary" onClick={() => setAsk(p.key!)}>{p.key.label}</button></div> : <p className="muted">An admin creates the key.</p>}</>}
    </li>
  );
  return (
    <>
      <Title sub={p.intro}>{p.name}</Title>
      <p className="back"><a href="#/integrations">All integrations</a></p>
      <section className="panel" aria-labelledby="setup">
        <div className="section-head"><div><h2 id="setup">Set it up</h2></div>
          <div className="head-actions"><span role="status" className="muted">{said}</span><button onClick={async () => { try { await navigator.clipboard.writeText(handover(p, at)); setSaid("Copied. The key isn't in it."); } catch { setSaid("Couldn't copy."); } }}>Copy for a developer</button></div>
        </div>
        <ol className="steps">{p.id !== "assistants" && makeKey}{steps(p.steps)}</ol>
      </section>
      {p.hook && <Hooks admin={admin} style={p.hook} title={p.id === "code" ? "Tell it when something's published" : "Where to send messages"} sub="It hears within 15 minutes. If it's down, the hub tries again until it gets through." />}
      {p.more && <section className="panel" aria-labelledby="more"><div className="section-head"><h2 id="more">{p.more.title}</h2></div><ol className="steps">{p.id === "assistants" && makeKey}{steps(p.more.steps)}</ol></section>}
      {admin && p.key && <PlatformKeys key={version} platform={p} sending={SENDING[p.id]} onAsk={setAsk} />}
      {ask && <NewKey ask={ask} platform={p.id} onClose={() => setAsk(null)} onMade={(m) => { setAsk(null); setMade(m); setVersion((v) => v + 1); if (!m.reads) requestAnimationFrame(() => document.getElementById("setup")?.scrollIntoView()); }} />}
    </>
  );
}

const WAIT = 5_000, GIVE_UP = 60;
/** The new key, shown once, and a watch for its first use so nobody has to guess whether it worked. */
function Made({ made, name, onUsed }: { made: { id: string; token: string; says: string; reads: boolean }; name: string; onUsed: () => void }) {
  const [used, setUsed] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const watching = !used && tries < GIVE_UP;
  useEffect(() => {
    if (!watching) return;
    const t = setTimeout(async () => {
      // Nobody is looking at a hidden tab, so it costs nothing.
      if (!document.hidden) try { const { tokens } = await api<{ tokens: ApiKey[] }>("/tokens"); const at = tokens.find((k) => k.id === made.id)?.last_used_at; if (at) { setUsed(at); onUsed(); return; } } catch { /* tries again */ }
      setTries((n) => n + 1);
    }, WAIT);
    return () => clearTimeout(t);
  }, [tries, watching]);
  return (
    <>
      <p><strong>Copy it now. It won't be shown again.</strong> {made.says}{made.reads && " It's already filled in below."}</p>
      <Snippet label="The new key">{made.token}</Snippet>
      <p role="status" className={`dot dot-${used ? "on" : "partly"}`}>{used ? `Working. ${name} made its first request at ${new Date(used).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}.` : watching ? "Waiting for its first request. This changes by itself." : "Nothing yet. Reload the page to check again."}</p>
    </>
  );
}

function PlatformKeys({ platform: p, sending, onAsk }: { platform: Platform; sending?: Key; onAsk: (k: Key) => void }) {
  const load = useLoad<{ tokens: ApiKey[] }>("/tokens");
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  return (
    <section className="panel" aria-labelledby="keys">
      <div className="section-head"><div><h2 id="keys">Its keys</h2><p className="muted">Revoke one and it stops working straight away.</p></div>{sending && <div className="head-actions"><button onClick={() => onAsk(sending)}>{sending.label}</button></div>}</div>
      <div aria-live="polite">{message && <p className="notice notice-good">{message}</p>}</div>
      <Loaded load={load}>
        {({ tokens }) => {
          const keys = tokens.filter((t) => (t.platform ?? (["read_api", "intake"].includes(t.scope) ? "code" : "")) === p.id && !t.revoked_at);
          return keys.length === 0 ? <p className="muted">None yet.</p> : (
            <ul className="rows">{keys.map((t) => (
              <li key={t.id}><div>
                <span className="row-title">{t.name}</span>
                <span className="row-meta">{t.scope === "intake" ? "Sends to the hub" : "Reads from the hub"}. {t.signed_in ? "Signed in" : "Created"} {fmtDate(t.created_at)}. {t.last_used_at ? `Last used ${fmtDate(t.last_used_at)}` : "Never used"}.</span>
                {t.expires_at && Date.parse(t.expires_at) <= Date.now() ? <Tag tone="warn">Expired</Tag> : <button className="row-end" onClick={() => { setError(""); setMessage(""); setRevoking(t); }}>Revoke<span className="visually-hidden"> {t.name}</span></button>}
              </div></li>
            ))}</ul>
          );
        }}
      </Loaded>
      {revoking && (
        <Dialog title={`Revoke ${revoking.name}?`} onClose={() => setRevoking(null)}>
          <p>Anything using this key stops working straight away. You can't undo this.</p>
          {error && <p className="field-error" role="alert">{error}</p>}
          <div className="actions"><button onClick={() => setRevoking(null)}>Cancel</button><button className="danger" onClick={async () => {
            try { await api(`/tokens/${revoking.id}`, { method: "DELETE" }); await load.reload(); setMessage(`${revoking.name} revoked.`); setRevoking(null); } catch (x) { setError((x as ApiError).message); }
          }}>Revoke key</button></div>
        </Dialog>
      )}
    </section>
  );
}

function NewKey({ ask, platform, onClose, onMade }: { ask: Key; platform: string; onClose: () => void; onMade: (m: { id: string; token: string; says: string; reads: boolean }) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={ask.scope === "intake" ? "Create a key for sending" : "Create a key"} onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget), notes = f.get("notes") === "on";
        setBusy(true); setError("");
        try {
          const r = await api<{ id: string; token: string }>("/tokens", { body: { name: String(f.get("name")).trim(), scope: ask.scope, platform, notes, ...(ask.shelf ? { shelf: ask.shelf } : {}) } });
          onMade({ ...r, reads: ask.scope === "read_api", says: `${ask.says}${notes ? " That includes Wedge's notes, so give it only to people who may read them." : ""}` });
        } catch (x) { setError((x as ApiError).message); setBusy(false); }
      }}>
        <label>What will use it<input name="name" required maxLength={100} defaultValue={ask.name} /></label>
        {ask.notes && <label className="check"><input type="checkbox" name="notes" />Let it search Wedge's notes too</label>}
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? "Creating…" : "Create key"}</button></div>
      </form>
    </Dialog>
  );
}
