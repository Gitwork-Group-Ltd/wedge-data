import { useState } from "react";
import { api, useLoad, type ApiError } from "../api.js";
import { sorted, Table, useKept, type Column, type Sort } from "../Table.js";
import { Dialog, Empty, fmtDate, Loaded, Title } from "../ui.js";

interface Month { period: string; so_far: boolean; figures: Record<string, number>; revenue: number | null; spend: number | null; left: number | null }
interface Cost { id: string; date: string; what: string; category: string; net: number; vat: number; ref: string | null; source: string }
export interface BusinessData {
  months: Month[]; costs: Cost[]; read_at: string | null; sources: string[]; labels: Record<string, { label: string; unit: string | null }>;
  spend: { total: number; by: { category: string; net: number }[]; from: string | null; to: string | null };
}
const KIND: Record<string, string> = { development: "Development", support: "Support", design: "Design", data: "Data and APIs", hosting: "Hosting", marketing: "Marketing", legal: "Legal", other: "Other" };
const money = (n: number) => n.toLocaleString("en-GB", { style: "currency", currency: "GBP", minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });
const count = (n: number | null | undefined) => (n === null || n === undefined ? null : n.toLocaleString("en-GB"));
export const monthName = (p: string) => new Date(`${p}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
/** The newest whole month with this figure. A month still running would look like a fall. */
export const lastFull = (months: Month[], key: string) => months.find((m) => !m.so_far && m.figures[key] !== undefined);

export function Business() {
  const load = useLoad<BusinessData>("/business");
  const [sort, setSort] = useKept<Sort | null>("business:sort", null);
  const [costSort, setCostSort] = useKept<Sort | null>("business:costs", null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Cost | null>(null);
  const [message, setMessage] = useState("");
  const f = (key: string, label: string): Column<Month> => ({ key, label, show: (m) => count(m.figures[key]), by: (m) => m.figures[key], end: true });
  const cols: Column<Month>[] = [
    { key: "month", label: "Month", show: (m) => <>{monthName(m.period)}{m.so_far && <span className="muted"> so far</span>}</>, by: (m) => m.period },
    { key: "revenue", label: "Revenue", show: (m) => m.revenue !== null && money(m.revenue) || null, by: (m) => m.revenue, end: true },
    { key: "spend", label: "Costs", show: (m) => (m.spend !== null ? money(m.spend) : null), by: (m) => m.spend, end: true },
    { key: "left", label: "Left over", show: (m) => (m.left !== null ? money(m.left) : null), by: (m) => m.left, end: true },
    f("premium_subscribers", "Subscribers"), f("new_users", "New golfers"), f("active_users", "Active golfers"), f("rounds_played", "Rounds played"), f("scores_entered", "Scores entered"),
  ];
  const costCols: Column<Cost>[] = [
    { key: "what", label: "What for", show: (c) => c.what, by: (c) => c.what },
    { key: "date", label: "Date", show: (c) => fmtDate(c.date), by: (c) => c.date },
    { key: "category", label: "Type", show: (c) => KIND[c.category] ?? c.category, by: (c) => KIND[c.category] ?? c.category },
    { key: "net", label: "Before VAT", show: (c) => money(c.net), by: (c) => c.net, end: true },
    { key: "vat", label: "VAT", show: (c) => (c.vat ? money(c.vat) : null), by: (c) => c.vat, end: true },
    { key: "source", label: "From", show: (c) => [c.source, c.ref].filter(Boolean).join(", "), by: (c) => c.source },
    { key: "remove", label: "Remove", show: (c) => <button onClick={() => setRemoving(c)}>Remove<span className="visually-hidden"> {c.what}, {fmtDate(c.date)}</span></button> },
  ];
  const done = (text: string) => { setAdding(false); setRemoving(null); setMessage(text); void load.reload(); };
  return (
    <>
      <Title sub="Wedge's money and usage. Only admins see this page. It's never in the Data API, and the AI can't read it.">Business</Title>
      <div aria-live="polite">{message && <p className="notice notice-good">{message}</p>}</div>
      <Loaded load={load}>{(d) => {
        const paid = lastFull(d.months, "revenue_cash"), subs = lastFull(d.months, "premium_subscribers"), used = lastFull(d.months, "active_users");
        const both = d.months.some((m) => m.left !== null);
        const seen = cols.filter((c) => c.key === "month" || d.months.some((m) => (c.by!(m) ?? null) !== null));
        return (
          <>
            <dl className="facts">
              <div><dt>Revenue{paid && `, ${monthName(paid.period)}`}</dt><dd>{paid ? money(paid.revenue!) : "Not known yet"}</dd></div>
              <div><dt>Subscribers{subs && `, ${monthName(subs.period)}`}</dt><dd>{subs ? count(subs.figures.premium_subscribers) : "Not known yet"}</dd></div>
              <div><dt>Active golfers{used && `, ${monthName(used.period)}`}</dt><dd>{used ? count(used.figures.active_users) : "Not known yet"}</dd></div>
              <div><dt>Costs recorded{d.spend.from && `, ${monthName(d.spend.from.slice(0, 7))} to ${monthName(d.spend.to!.slice(0, 7))}`}</dt><dd>{money(d.spend.total)}</dd></div>
            </dl>
            <section className="panel" aria-labelledby="months">
              <div className="section-head"><div><h2 id="months">Month by month</h2>
                <p className="muted">{d.months.length > 0 && !both ? "No month has both its revenue and its costs yet, so there's no profit or loss to show." : "Left over is revenue less the costs recorded for that month."}{d.read_at && ` Figures last read ${fmtDate(d.read_at)}.`}</p></div></div>
              {d.months.length ? <Table caption="Monthly figures" cols={seen} rows={sorted(d.months, seen, sort)} id={(m) => m.period} sort={sort} onSort={setSort} /> : <Empty title="No figures yet">Monthly figures show up here once they're loaded.</Empty>}
            </section>
            <Golf d={d} />
            <section className="panel" aria-labelledby="costs">
              <div className="section-head"><div><h2 id="costs">Costs</h2>
                {d.spend.by.length > 0 && <p className="muted">{d.spend.by.map((b) => `${KIND[b.category] ?? b.category} ${money(b.net)}`).join(", ")}. All before VAT.</p>}</div>
                <button className="primary" onClick={() => setAdding(true)}>Add cost</button></div>
              {d.costs.length ? <Table caption="Every cost" cols={costCols} rows={sorted(d.costs, costCols, costSort)} id={(c) => c.id} sort={costSort} onSort={setCostSort} /> : <Empty title="No costs yet">Add invoices, hosting and data fees to see what's left each month.</Empty>}
            </section>
          </>
        );
      }}</Loaded>
      {adding && <AddCost onClose={() => setAdding(false)} onDone={() => done("Cost added.")} />}
      {removing && <RemoveCost cost={removing} onClose={() => setRemoving(null)} onDone={() => done("Cost removed.")} />}
    </>
  );
}

/** What golfers play, for the newest month that says. Names come from the labels, which are that month's. */
function Golf({ d }: { d: BusinessData }) {
  const of = (m: Month, start: string) => Object.entries(m.figures).filter(([k]) => k.startsWith(start)).map(([k, n]) => ({ name: d.labels[k]?.label ?? k, n })).sort((a, b) => b.n - a.n);
  const month = d.months.find((m) => m.figures.course_1 !== undefined);
  if (!month) return null;
  return (
    <section className="panel" aria-labelledby="played">
      <div className="section-head"><div><h2 id="played">What golfers play</h2><p className="muted">In the Wedge app, {monthName(month.period)}{month.so_far && " so far"}.</p></div></div>
      <div className="halves">
        <div><h3>Most played courses</h3><ol className="tally">{of(month, "course_").map((x) => <li key={x.name}><span>{x.name}</span><span>{count(x.n)} rounds</span></li>)}</ol></div>
        <div><h3>Kinds of game</h3><ul className="tally">{of(month, "mode_").map((x) => <li key={x.name}><span>{x.name}</span><span>{x.n}%</span></li>)}</ul></div>
      </div>
    </section>
  );
}

const pounds = (v: string) => v.replace(/[£,\s]/g, "");
function AddCost({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title="Add cost" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget), text = (k: string) => String(f.get(k) ?? "").trim();
        setBusy(true); setError("");
        try { await api("/business/costs", { body: { what: text("what"), date: text("date"), category: text("category"), net: pounds(text("net")), vat: pounds(text("vat")) } }); onDone(); }
        catch (x) { setError((x as ApiError).message); setBusy(false); }
      }}>
        <label>What for<input name="what" required maxLength={200} autoComplete="off" /></label>
        <label>Date<input name="date" type="date" required /></label>
        <label>Type<select name="category" required defaultValue=""><option value="" disabled>Choose a type</option>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label>Amount before VAT, in pounds<input name="net" inputMode="decimal" required autoComplete="off" /></label>
        <label>VAT, in pounds (optional)<input name="vat" inputMode="decimal" autoComplete="off" /></label>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? "Adding…" : "Add cost"}</button></div>
      </form>
    </Dialog>
  );
}

function RemoveCost({ cost, onClose, onDone }: { cost: Cost; onClose: () => void; onDone: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title="Remove cost" onClose={onClose}>
      <p>{cost.what}, {fmtDate(cost.date)}, {money(cost.net)}. It can't be brought back, but you can add it again.</p>
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="actions"><button onClick={onClose}>Cancel</button><button className="danger" disabled={busy} onClick={async () => {
        setBusy(true); setError("");
        try { await api(`/business/costs/${cost.id}`, { method: "DELETE" }); onDone(); } catch (x) { setError((x as ApiError).message); setBusy(false); }
      }}>{busy ? "Removing…" : "Remove cost"}</button></div>
    </Dialog>
  );
}

/** The one line admins get on the dashboard. */
export function BusinessLine() {
  const load = useLoad<BusinessData>("/business");
  const d = load.data;
  if (!d?.months.length) return null;
  const paid = lastFull(d.months, "revenue_cash"), subs = lastFull(d.months, "premium_subscribers"), used = lastFull(d.months, "active_users");
  const parts = [paid && `${money(paid.revenue!)} revenue in ${monthName(paid.period)}`, subs && `${count(subs.figures.premium_subscribers)} subscribers`, used && `${count(used.figures.active_users)} active golfers`, d.spend.to && `${money(d.spend.total)} of costs recorded up to ${monthName(d.spend.to.slice(0, 7))}`].filter(Boolean);
  return (
    <section className="panel" aria-labelledby="business">
      <div className="section-head"><div><h2 id="business">Business</h2><p>{parts.join(", ")}.</p><p className="muted">Only admins see this.</p></div><a className="button" href="#/business">Open Business</a></div>
    </section>
  );
}
