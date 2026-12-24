import { useState } from "react";
import { api, useLoad, type ApiError, type Hook } from "../api.js";
import { Dialog, Empty, fmtTime, KeyReveal, Loaded, Tag } from "../ui.js";

const ROOT: Record<string, string> = { venue: "Venues", course: "Courses", equipment: "Equipment" };

/** Platforms told when something is published. A setup page shows only its own style. */
export function Hooks({ admin, style, title, sub }: { admin: boolean; style: "events" | "slack"; title: string; sub: string }) {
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
        <div><h2 id="told">{title}</h2><p className="muted">{sub}</p></div>
        {admin && <div className="head-actions"><button onClick={() => { setMessage(null); setAdding(true); }}>Add an address</button></div>}
      </div>
      <div aria-live="polite">{message && <p className={`notice notice-${message.tone}`}>{message.text}</p>}</div>
      <Loaded load={load}>
        {({ hooks: all }) => { const hooks = all.filter((h) => h.style === style); return hooks.length === 0 ? <Empty title="No address yet">{admin ? "Add the one the other platform gave you." : "An admin can add one."}</Empty> : (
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
        ); }}
      </Loaded>
      {adding && <AddHook style={style} onClose={() => setAdding(false)} onDone={async (name, token) => { setAdding(false); await load.reload(); setMessage({ tone: "good", text: `${name} added and switched off. Send a test, then switch it on.` }); if (token) setSecret({ name, token }); }} />}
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

function AddHook({ style, onClose, onDone }: { style: "events" | "slack"; onClose: () => void; onDone: (name: string, token: string | null) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title="Add an address" onClose={onClose}>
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
        <fieldset><legend>Tell it about</legend>{Object.entries(ROOT).map(([k, l]) => <label key={k} className="check"><input type="checkbox" name="roots" value={k} defaultChecked />{l}</label>)}</fieldset>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? "Adding…" : "Add address"}</button></div>
      </form>
    </Dialog>
  );
}
