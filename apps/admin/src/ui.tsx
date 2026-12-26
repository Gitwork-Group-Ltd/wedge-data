import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ApiError, Load } from "./api.js";

export const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "No date");
export const fmtTime = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const fmtValue = (v: string | number | null | undefined, unit?: string | null) =>
  v === null || v === undefined ? "Not set" : `${typeof v === "number" ? v.toLocaleString("en-GB") : v}${unit ? ` ${unit}` : ""}`;

/** Wedge's own icons, from the Figma icon set. They take the colour of the text around them. */
export type IconName = "dashboard" | "check" | "map" | "bag" | "document" | "subscribe" | "globe" | "notes" | "logout" | "hourglass" | "golf-hole" | "search" | "groups";
export const Icon = ({ name }: { name: IconName }) => <span className={`icon icon-${name}`} aria-hidden="true" />;

/** The page's name, shown in the bar at the top. */
export function Title({ children, sub }: { children: string; sub?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = `${children} · Golf Data Hub`;
    ref.current?.focus({ preventScroll: true });
  }, [children]);
  return createPortal(
    <>
      <h1 ref={ref} tabIndex={-1}>{children}</h1>
      {sub && <p className="sub">{sub}</p>}
    </>,
    document.getElementById("page-title")!,
  );
}

export function Tag({ tone = "plain", children }: { tone?: "plain" | "good" | "warn" | "bad"; children: ReactNode }) {
  return <span className={`tag tag-${tone}`}>{children}</span>;
}

export type Band = "green" | "amber" | "red";
const BAND: Record<Band, string> = { green: "Rich", amber: "Getting there", red: "Thin" };
/** How complete our own data is, as a figure and a colour that also has a name. */
export function Score({ score, band }: { score: number; band: Band }) {
  return <span className={`score score-${band}`} title={BAND[band]}>{score}%<span className="visually-hidden"> complete, {BAND[band].toLowerCase()}</span></span>;
}

/** The W: nothing we show here depends on a paid provider. */
export function WedgeMark() {
  return <span className="w-mark" role="img" aria-label="Wedge Data only" title="All free or Wedge's own. Nothing here needs golfapi.io"><svg viewBox="-1 7 35 25" width="21" height="15" aria-hidden="true"><path fill="currentColor" d="M4.78273 9.60533C5.20982 9.56898 5.69017 9.57254 6.12018 9.57473C7.37665 9.60945 8.7144 9.53173 9.91976 9.97731C11.9261 10.719 10.1234 12.467 10.2901 13.4298C10.5004 14.6441 11.2301 16.4134 11.6849 17.5423C12.7314 20.1394 13.6004 17.379 14.0183 16.2711C14.6336 15.0897 14.1163 13.6686 13.0426 12.8604C9.57102 10.2472 14.966 9.49963 16.8964 9.57654C18.2988 9.63239 21.7057 9.38105 22.5972 10.8298C23.0964 11.641 21.7307 12.384 21.451 12.9368C21.1894 13.7831 23.3489 18.1122 23.9018 18.337C24.8091 18.7058 26.1074 13.8833 26.1707 13.2123C26.1982 12.9198 25.8736 12.64 25.635 12.5456C22.5736 11.0036 25.4937 9.37748 27.5391 9.56966C28.6945 9.67824 30.8096 9.36889 31.4868 10.6543C32.125 11.8659 30.5302 12.6867 30.0317 13.4775C29.5936 14.2298 29.2788 15.2068 28.9744 16.0145C28.7295 16.7838 28.2414 17.9324 27.9392 18.7087L26.4196 22.6698C25.8706 24.0641 24.582 27.9157 23.7096 28.8291C23.2811 29.2832 22.6901 29.5487 22.0661 29.5673C20.9058 29.5904 20.2443 28.7888 19.8201 27.8091C19.5098 27.0923 19.2075 26.3716 18.9055 25.6518C18.4296 24.5277 17.9617 23.4001 17.5019 22.2692C17.3187 21.8169 16.8604 20.3932 16.3148 20.4053C15.7692 20.6792 15.1594 22.4598 14.905 23.0954L13.5992 26.3472C13.0509 27.7267 12.6212 29.5058 10.849 29.568C9.67419 29.6093 8.92302 29.0662 8.45289 28.0097C7.81078 26.5667 7.27545 25.069 6.70434 23.5981L4.06319 16.9111C3.7076 15.9904 2.9046 13.4415 2.08879 12.9841C0.513808 12.1011 0.935766 10.5799 2.45846 10.0492C3.08738 9.82999 4.11502 9.62771 4.78273 9.60533Z" /></svg></span>;
}

export function ErrorBox({ error, retry }: { error: ApiError; retry?: () => void }) {
  const signedOut = error.status === 401;
  const head = signedOut ? "You're signed out" : error.status === 403 ? "You don't have access to this" : error.status === 404 ? "Not found" : "That didn't load";
  // The thing this page is about doesn't exist, so that's the page.
  if (error.status === 404) return <><Title>{head}</Title><p role="alert">{error.message}</p></>;
  return (
    <div className="notice notice-bad" role="alert">
      <h2>{head}</h2>
      <p>{signedOut ? "Reload the page to sign in again." : error.message}</p>
      {signedOut ? <button onClick={() => location.reload()}>Reload</button> : retry && error.status !== 403 && <button onClick={retry}>Try again</button>}
    </div>
  );
}

/** Loading, error and permission states in one place, so no page can forget them. */
export function Loaded<T>({ load, children }: { load: Load<T>; children: (data: T) => ReactNode }) {
  if (load.data) return <>{children(load.data)}</>;
  if (load.error) return <ErrorBox error={load.error} retry={load.reload} />;
  return <p className="loading" role="status">Loading…</p>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><h2>{title}</h2>{children && <p>{children}</p>}</div>;
}

/** Search box with its label above, a wide field and how many were found underneath. */
export function Search({ label, hint, value, onChange, children, found }: { label: string; hint: string; value: string; onChange: (v: string) => void; children?: ReactNode; found: string }) {
  const id = useId();
  return (
    <search className="finder">
      <form onSubmit={(e) => e.preventDefault()}>
        <div className="finder-field">
          <label htmlFor={id}>{label}</label>
          <span className="finder-box"><Icon name="search" />
            <input id={id} type="search" value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={`${id}-hint`} autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} enterKeyHint="search" />
          </span>
        </div>
        {children}
      </form>
      <p id={`${id}-hint`} className="muted">{hint}</p>
      <p role="status" className="finder-found">{found}</p>
    </search>
  );
}

/** Waits for a pause in typing before anything is sent. */
export function useSettled(text: string): string {
  const [q, set] = useState(text.trim());
  useEffect(() => { const t = setTimeout(() => set(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  return q;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
export const countryName = (code: string) => { try { return new Intl.DisplayNames(["en-GB"], { type: "region" }).of(code) ?? code; } catch { return code; } };

export function StatCard({ icon, label, value, caption, href }: { icon: IconName; label: string; value: number; caption: string; href: string }) {
  return (
    <li className="stat">
      <span className="tile"><Icon name={icon} /></span>
      <a href={href}>{label}</a>
      <strong>{value.toLocaleString("en-GB")}</strong>
      <p>{caption}</p>
    </li>
  );
}

/** A square with the first letters of a name, as the admin console shows groups. */
export const Initials = ({ name }: { name: string }) => <span className="initials" aria-hidden="true">{name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("")}</span>;

/** Native modal dialog: focus, Esc and the inert background come from the browser. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  // Layout effect, so close() runs while the dialog is still in the page and can hand focus back.
  useLayoutEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby="dialog-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <h2 id="dialog-title">{title}</h2>
      {children}
      <button type="button" className="close" onClick={onClose}><span className="visually-hidden">Close</span></button>
    </dialog>
  );
}

/** A new key, shown once. */
export function KeyReveal({ name, token, onClose, children }: { name: string; token: string; onClose: () => void; children: ReactNode }) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  return (
    <Dialog title={`Key for ${name}`} onClose={onClose}>
      <p><strong>Copy it now. It won't be shown again.</strong> {children}</p>
      <label>Key<input readOnly value={token} onFocus={(e) => e.target.select()} /></label>
      <p role="status">{copied === "yes" ? "Copied." : copied === "no" ? "Couldn't copy. Select the key and copy it yourself." : ""}</p>
      <div className="actions"><button onClick={() => navigator.clipboard.writeText(token).then(() => setCopied("yes"), () => setCopied("no"))}>Copy key</button><button className="primary" onClick={onClose}>Done</button></div>
    </Dialog>
  );
}

let lastSaid = "";
/** Copies text and says so for a moment. A repeated message gets a space on the end, or VoiceOver stays silent. */
export function useCopy(): [string, (text: string, done?: string) => Promise<void>] {
  const [said, setSaid] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async (text: string, done = "Copied") => {
    let message = done;
    try { await navigator.clipboard.writeText(text); } catch { message = "Couldn't copy. Select the text instead."; }
    if (message === lastSaid) message += "\u00A0";
    lastSaid = message;
    clearTimeout(timer.current); setSaid(message); timer.current = setTimeout(() => setSaid(""), 3000);
  };
  return [said, copy];
}

/** Text to copy into another platform, with the button beside it. */
export function Snippet({ label, children }: { label: string; children: string }) {
  const [said, copy] = useCopy();
  return (
    <div className="snippet">
      <pre tabIndex={0} role="region" aria-label={label}><code>{children}</code></pre>
      <div><button type="button" onClick={() => copy(children)}>Copy<span className="visually-hidden"> {label}</span></button><span role="status">{said}</span></div>
    </div>
  );
}
