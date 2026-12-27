import { useState } from "react";
import { api, useLoad, type ApiError, type Me } from "../api.js";
import { Dialog, Loaded, Snippet, Tag, Title } from "../ui.js";

type Role = Me["role"];
interface User { email: string; role: Role; active: number }
const ROLE: Record<Role, [string, string]> = { admin: ["Admin", "Sees and changes everything, Business included"], reviewer: ["Reviewer", "Can also approve or undo what the AI did"], viewer: ["Viewer", "Can look at everything except Business"] };

const hub = () => location.origin + location.pathname;
/** Ready to send. The address is the one they sign in with, so there's no guessing which. */
const invite = (email?: string) => `The Wedge Data Hub is ready for you: ${hub()}

1. Open the link and type ${email ? `this address: ${email}` : "your work email"}
2. Cloudflare emails you a code. Type it in. If it doesn't show up in a minute or two, check your junk folder.
3. That's it. You stay signed in for 30 days on that device.`;

export function Share({ me }: { me: Me }) {
  const load = useLoad<{ users: User[] }>("/users");
  const [editing, setEditing] = useState<User | "new" | null>(null);
  const [message, setMessage] = useState("");
  return (
    <>
      <Title sub="Who can get into the hub, and a message to send them.">Share</Title>
      <div aria-live="polite">{message && <p className="notice notice-good">{message}</p>}</div>
      <section className="panel" aria-labelledby="people">
        <div className="section-head"><h2 id="people">People</h2><button className="primary" onClick={() => setEditing("new")}>Add person</button></div>
        <Loaded load={load}>{({ users }) => (
          <ul className="rows people">
            {users.map((u) => (
              <li key={u.email}><div>
                <span className="row-title">{u.email}</span>
                <span className="row-meta">{u.active ? `${ROLE[u.role][0]}. ${ROLE[u.role][1]}.` : "Can't get in."}</span>
                <span className="row-end actions-inline">
                  {u.email === me.email ? <Tag tone="good">You</Tag> : <>
                    {!!u.active && <a className="button" href={`mailto:${encodeURIComponent(u.email).replace("%40", "@")}?subject=${encodeURIComponent("Your way into the Wedge Data Hub")}&body=${encodeURIComponent(invite(u.email).replaceAll("\n", "\r\n"))}`}>Email invite<span className="visually-hidden"> to {u.email}</span></a>}
                    <button onClick={() => setEditing(u)}>Change<span className="visually-hidden"> {u.email}</span></button>
                  </>}
                </span>
              </div></li>
            ))}
          </ul>
        )}</Loaded>
      </section>
      <section className="panel letter" aria-labelledby="message">
        <h2 id="message">Message to send</h2>
        <p>Paste this into Slack or an email. Email invite writes the same message in your own email app, so it comes from you.</p>
        <Snippet label="message">{invite()}</Snippet>
      </section>
      <section className="panel" aria-labelledby="signin">
        <h2 id="signin">How sign-in works</h2>
        <p>There are no passwords. Cloudflare checks the address against its own list, then emails a code. It shows the same screen to an address that isn't on that list, but no code is sent.</p>
        <p>So somebody new has to be in both places: here, and in Cloudflare under Zero Trust, Access, Applications, Golf Data Hub admin, Policies.</p>
      </section>
      {editing && <Person user={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={(text) => { setEditing(null); setMessage(text); void load.reload(); }} />}
    </>
  );
}

function Person({ user, onClose, onDone }: { user: User | null; onClose: () => void; onDone: (text: string) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(email: string, role: Role, active: boolean) {
    setBusy(true); setError("");
    try {
      await api(`/users/${encodeURIComponent(email)}`, { method: "PUT", body: { role, active } });
      onDone(user ? (active ? `${email} saved.` : `${email} can't get in any more.`) : `${email} added. Now add the same address to the Cloudflare policy, or they won't get a code.`);
    } catch (x) { setError((x as ApiError).message); setBusy(false); }
  }
  return (
    <Dialog title={user ? "Change access" : "Add person"} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void save(user?.email ?? String(f.get("email")).trim(), f.get("role") as Role, true); }}>
        {user ? <p>{user.email}</p> : <label>Email<input name="email" type="email" required autoComplete="off" /></label>}
        <label>Role<select name="role" defaultValue={user?.role ?? "viewer"}>{(["viewer", "reviewer", "admin"] as const).map((r) => <option key={r} value={r}>{ROLE[r][0]}</option>)}</select></label>
        <p className="muted">Viewers can look at everything except Business. Reviewers can also approve or undo what the AI did. Admins see and change everything.</p>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="actions">
          {!!user?.active && <button type="button" className="danger" disabled={busy} onClick={() => save(user.email, user.role, false)}>Remove access</button>}
          <button className="primary" disabled={busy}>{busy ? "Saving…" : user ? (user.active ? "Save" : "Let back in") : "Add person"}</button>
        </div>
      </form>
    </Dialog>
  );
}
