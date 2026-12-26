import { useEffect, useState } from "react";
import { roleAtLeast } from "@hub/schema";
import { api, useLoad, type ApiError, type ApiKey, type Me } from "../api.js";
import { Dialog, Empty, fmtDate, KeyReveal, Loaded, Tag, Title } from "../ui.js";

interface Endpoint { summary: string; parameters?: { name: string; in: string; required?: boolean }[] }
interface Spec { paths: Record<string, Record<string, Endpoint>> }

export function Outputs({ me }: { me: Me }) {
  const [spec, setSpec] = useState<Spec | "error" | null>(null);
  useEffect(() => { fetch("/v1/openapi.json").then((r) => (r.ok ? r.json() : Promise.reject())).then(setSpec, () => setSpec("error")); }, []);
  const base = `${location.origin}/v1`;
  const admin = roleAtLeast(me.role, "admin");
  return (
    <>
      <Title sub="Approved data only. Every value can be traced to its source, licence and dates.">Data API</Title>
      <section className="panel" aria-labelledby="ends">
        <div className="section-head"><div><h2 id="ends">What it serves</h2><p className="muted">Base address <code>{base}</code></p></div><div className="head-actions"><a href="/v1/openapi.json" target="_blank" rel="noreferrer">OpenAPI file<span className="visually-hidden"> (opens in a new tab)</span></a></div></div>
        {spec === null ? <p className="loading" role="status">Loading…</p> : spec === "error" ? <p className="notice notice-bad">The API description didn't load. Reload the page to try again.</p> : (
          <ul className="ends">
            {Object.entries(spec.paths).flatMap(([path, methods]) => Object.entries(methods).map(([method, end]) => {
              const q = end.parameters?.filter((p) => p.in === "query") ?? [];
              return <li key={method + path}><code>{method.toUpperCase()} {path}</code><span>{end.summary}{q.length > 0 && <span className="muted"> Filters: {q.map((p) => p.name + (p.required ? " (required)" : "")).join(", ")}</span>}</span></li>;
            }))}
          </ul>
        )}
        <h3>Example</h3>
        <pre tabIndex={0} aria-label="Example request"><code>{`curl -H "Authorization: Bearer YOUR_KEY" \\\n  "${base}/courses?country=GB"`}</code></pre>
        <p className="muted">Setting up a platform? <a href="#/integrations">Integrations</a> has a page for each, with the steps written out.</p>
        <p className="muted">To load everything into another system, page through <code>/export/courses</code> and <code>/export/venues</code> once, then poll <code>/changes</code>. For a spreadsheet, add <code>format=csv</code> to the venues one.</p>
        <p className="muted">Already have a list of clubs? Send names and locations to <code>/match</code>, up to 50 at a time, and get our IDs back.</p>
      </section>
      {admin ? <Keys scope="read_api" title="API keys" sub="These can read approved data and nothing else." limits="It can read approved data and nothing else." /> : <p className="notice">Admins create and revoke API keys.</p>}
      {admin && <Keys scope="agent" title="Agent keys" sub="For Hermes, or the Ollama reader in the agent folder. A key can read what's on the list and propose values. It can't approve, publish or delete." limits="It can read what's on the list and propose values. It can't approve, publish or delete." />}
    </>
  );
}

export function Keys({ scope, title, sub, limits }: { scope: "read_api" | "agent"; title: string; sub: string; limits: string }) {
  const load = useLoad<{ tokens: ApiKey[] }>("/tokens");
  const [adding, setAdding] = useState(false);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const [made, setMade] = useState<{ name: string; token: string } | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  return (
    <section className="panel" aria-labelledby={`keys-${scope}`}>
      <div className="section-head"><div><h2 id={`keys-${scope}`}>{title}</h2><p className="muted">{sub}</p></div><div className="head-actions"><button className={scope === "read_api" ? "primary" : undefined} onClick={() => { setError(""); setAdding(true); }}>Create key</button></div></div>
      <div aria-live="polite">{message && <p className="notice notice-good">{message}</p>}</div>
      <Loaded load={load}>
        {({ tokens }) => {
          const keys = tokens.filter((t) => t.scope === scope);
          return keys.length === 0 ? <Empty title="No keys yet">Create one for each thing that needs it, so you can revoke them one at a time.</Empty> : (
            <ul className="rows">
              {keys.map((t) => {
                const expired = !!t.expires_at && Date.parse(t.expires_at) <= Date.now();
                return (
                  <li key={t.id}><div>
                    <span className="row-title">{t.name}</span>
                    <span className="row-meta">{t.signed_in ? "Signed in" : "Created"} {fmtDate(t.created_at)}. {t.last_used_at ? `Last used ${fmtDate(t.last_used_at)}` : "Never used"}.{t.expires_at && ` ${expired ? "Expired" : t.signed_in ? "Lasts until" : "Expires"} ${fmtDate(t.expires_at)}.`}</span>
                    {t.revoked_at ? <Tag tone="bad">Revoked</Tag> : expired ? <Tag tone="warn">Expired</Tag> : <button className="row-end" onClick={() => { setError(""); setMessage(""); setRevoking(t); }}>Revoke<span className="visually-hidden"> {t.name}</span></button>}
                  </div></li>
                );
              })}
            </ul>
          );
        }}
      </Loaded>
      {adding && (
        <Dialog title={scope === "agent" ? "Create agent key" : "Create API key"} onClose={() => setAdding(false)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const name = String(f.get("name")).trim();
            const expires = String(f.get("expires") ?? "");
            try { const r = await api("/tokens", { body: { name, scope, ...(expires ? { expires_at: `${expires}T23:59:59Z` } : {}) } }); setAdding(false); setMade({ name, token: r.token }); await load.reload(); }
            catch (x) { setError((x as ApiError).message); }
          }}>
            <label>What will use it<input name="name" required maxLength={100} /></label>
            <label>Expires (optional)<input name="expires" type="date" min={new Date().toISOString().slice(0, 10)} /></label>
            {error && <p className="field-error" role="alert">{error}</p>}
            <div className="actions"><button type="button" onClick={() => setAdding(false)}>Cancel</button><button className="primary">Create key</button></div>
          </form>
        </Dialog>
      )}
      {revoking && (
        <Dialog title={`Revoke ${revoking.name}?`} onClose={() => setRevoking(null)}>
          <p>Anything using this key stops working straight away. You can't undo this.</p>
          {error && <p className="field-error" role="alert">{error}</p>}
          <div className="actions"><button onClick={() => setRevoking(null)}>Cancel</button><button className="danger" onClick={async () => {
            try { await api(`/tokens/${revoking.id}`, { method: "DELETE" }); await load.reload(); setMessage(`${revoking.name} revoked.`); setRevoking(null); } catch (x) { setError((x as ApiError).message); }
          }}>Revoke key</button></div>
        </Dialog>
      )}
      {made && <KeyReveal name={made.name} token={made.token} onClose={() => setMade(null)}>{limits}</KeyReveal>}
    </section>
  );
}
