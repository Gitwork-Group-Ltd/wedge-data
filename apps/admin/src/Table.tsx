import { useId, useState, type ReactNode } from "react";

export type Dir = "ascending" | "descending";
export interface Sort { key: string; dir: Dir }
export interface Column<T> {
  key: string; label: string; show: (row: T) => ReactNode;
  /** What it sorts by. Leave it out and the column can't be sorted here. Empty values always come last. */
  by?: (row: T) => string | number | null | undefined;
  /** Sorted by the server instead, so only the order is remembered. */
  far?: boolean;
  end?: boolean;
}
const collator = new Intl.Collator("en-GB", { numeric: true, sensitivity: "base" });

export function sorted<T>(rows: T[], cols: Column<T>[], sort: Sort | null): T[] {
  const by = cols.find((c) => c.key === sort?.key)?.by;
  if (!by) return rows;
  const way = sort!.dir === "ascending" ? 1 : -1;
  // Read each value once. Comparing would otherwise read it again every time.
  return rows.map((row) => ({ row, v: by(row) ?? null })).sort((a, b) =>
    a.v === null || b.v === null ? Number(a.v === null) - Number(b.v === null) : way * (typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : collator.compare(String(a.v), String(b.v)))).map((x) => x.row);
}

/** A list you can sort by its headings. The first column holds the link, and the whole row follows it. */
export function Table<T>({ caption, cols, rows, id, sort, onSort }: { caption: string; cols: Column<T>[]; rows: T[]; id: (row: T) => string; sort: Sort | null; onSort: (s: Sort) => void }) {
  const cap = useId();
  const [said, say] = useState("");
  return (
    <>
      <p role="status" className="visually-hidden">{said}</p>
      <div className="table-wrap list-wrap" role="region" aria-labelledby={cap} tabIndex={0}>
        <table className="list">
          <caption id={cap} className="visually-hidden">{caption}</caption>
          <thead><tr>{cols.map((c) => {
            const on = sort?.key === c.key ? sort.dir : undefined;
            return <th key={c.key} scope="col" aria-sort={on} className={c.end ? "end" : undefined}>{c.by || c.far
              ? <button type="button" aria-description="Sortable" onClick={() => { const dir: Dir = on === "ascending" ? "descending" : "ascending"; onSort({ key: c.key, dir }); say(`Sorted by ${c.label}, ${dir}`); }}>{c.label}</button> : c.label}</th>;
          })}</tr></thead>
          <tbody>{rows.map((r) => <tr key={id(r)}>{cols.map((c, i) => {
            const v = c.show(r), body = v === null || v === undefined || v === "" ? <span className="muted"><span aria-hidden="true">·</span><span className="visually-hidden">None</span></span> : v;
            return i === 0 ? <th key={c.key} scope="row">{body}</th> : <td key={c.key} className={c.end ? "end" : undefined}>{body}</td>;
          })}</tr>)}</tbody>
        </table>
      </div>
    </>
  );
}

/** Remembers a choice while the tab is open, so opening one row and coming back doesn't lose your place. */
export function useKept<T>(key: string, first: T): [T, (v: T) => void] {
  const [v, set] = useState<T>(() => { try { const s = sessionStorage.getItem(key); return s === null ? first : (JSON.parse(s) as T); } catch { return first; } });
  return [v, (next) => { set(next); try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* private window */ } }];
}

/** How many rows have each value, most first. */
export function tally<T>(rows: T[], of: (row: T) => string | null | undefined): [string, number][] {
  const m = new Map<string, number>();
  for (const r of rows) { const k = of(r); if (k) m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m].sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0]));
}

export function Choose({ label, any, value, onChange, options }: { label: string; any: string; value: string; onChange: (v: string) => void; options: [value: string, label: string][] }) {
  if (options.length < 2 && !value) return null;
  return <label className="finder-side">{label}<select value={value} onChange={(e) => onChange(e.target.value)}><option value="">{any}</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>;
}
