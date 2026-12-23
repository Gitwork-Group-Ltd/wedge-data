import { useState } from "react";
import { api, useLoad, type ApiError, type Me } from "../api.js";
import { Loaded, Title } from "../ui.js";

/** Shown when Claude or another assistant asks to connect. The server has already checked the request. */
export function Allow({ query, me }: { query: string; me: Me }) {
  const load = useLoad<{ request: Record<string, string>; name: string; goes_to: string; local: boolean; notes: boolean }>(`/signin?${query}`);
  const [notes, setNotes] = useState(true);
  const [state, setState] = useState<"" | "busy" | "gone">("");
  const [error, setError] = useState("");
  async function reply(allow: boolean) {
    setState("busy"); setError("");
    try {
      const { go } = await api("/signin", { body: { request: load.data!.request, allow, notes } });
      setState("gone");
      location.href = go;
    } catch (e) { setError((e as ApiError).message); setState(""); }
  }
  return (
    <>
      <Title sub="An assistant wants to look things up in the hub.">Connect an assistant</Title>
      <Loaded load={load}>
        {(a) => state === "gone" ? <p className="notice notice-good" role="status">Done. Go back to {a.name}. You can close this page.</p> : (
          <section className="panel" aria-labelledby="ask">
            <h2 id="ask">Let {a.name} in?</h2>
            <p>It will go back to <strong>{a.goes_to}</strong>. Only carry on if you've just started this yourself and that's where you expect to end up.</p>
            <ul>
              <li>It can search the published golf data as you, {me.email}.</li>
              <li>It can't change, approve or publish anything.</li>
              <li>An admin can cut it off at any time under Data API.</li>
            </ul>
            {a.notes && <label className="check"><input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} />Let it search Wedge's notes too, including meeting notes</label>}
            {error && <p className="field-error" role="alert">{error}</p>}
            <div className="actions"><button disabled={state !== ""} onClick={() => void reply(false)}>Don't allow</button><button className="primary" disabled={state !== ""} onClick={() => void reply(true)}>{state === "busy" ? "Connecting…" : "Allow"}</button></div>
          </section>
        )}
      </Loaded>
    </>
  );
}
