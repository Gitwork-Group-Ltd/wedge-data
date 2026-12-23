import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ApiError, Load } from "./api.js";

export const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "No date");
export const fmtTime = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const fmtValue = (v: string | number | null | undefined, unit?: string | null) =>
  v === null || v === undefined ? "Not set" : `${typeof v === "number" ? v.toLocaleString("en-GB") : v}${unit ? ` ${unit}` : ""}`;

/** Wedge's own icons, from the Figma icon set. They take the colour of the text around them. */
export type IconName = "dashboard" | "check" | "map" | "bag" | "document" | "subscribe" | "globe" | "notes" | "logout" | "hourglass" | "golf-hole";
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

export function ErrorBox({ error, retry }: { error: ApiError; retry?: () => void }) {
  const signedOut = error.status === 401;
  const head = signedOut ? "You're signed out" : error.status === 403 ? "You don't have access to this" : error.status === 404 ? "Not found" : "That didn't load";
  return (
    <div className="notice notice-bad" role="alert">
      <h2>{head}</h2>
      <p>{signedOut ? "Reload the page to sign in again." : error.message}</p>
      {signedOut ? <button onClick={() => location.reload()}>Reload</button> : retry && error.status !== 403 && error.status !== 404 && <button onClick={retry}>Try again</button>}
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
