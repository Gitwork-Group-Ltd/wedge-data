/** Wedge's own money and usage figures. Kept with its private notes, for admins only. No route here is open to a key, and no AI reads it. */
import { D1Adapter, type SqlDb } from "../lib/db.js";
import type { Env } from "../env.js";
import { badRequest, notFound } from "../lib/errors.js";
import { nowIso, uuidv7 } from "../lib/ids.js";
import { AuditRepo } from "../repo/audit.js";
import { brainDb } from "./brain.js";

export const COST_KINDS = ["development", "support", "design", "data", "hosting", "marketing", "legal", "other"] as const;
interface Figure { period: string; key: string; label: string; value: number; unit: string | null; so_far: number; source: string; read_at: string }
interface Cost { id: string; date: string; what: string; category: string; net: number; vat: number; ref: string | null; source: string; added_at: string }
const pence = (n: number) => Math.round(n * 100) / 100;

export async function business(env: Env) {
  const db = brainDb(env);
  const [figures, costs] = await Promise.all([
    db.all<Figure>("SELECT * FROM business_figures ORDER BY period, key"),
    db.all<Cost>("SELECT id, date, what, category, net, vat, ref, source, added_at FROM business_costs ORDER BY date DESC, id"),
  ]);
  const periods = [...new Set([...figures.map((f) => f.period), ...costs.map((c) => c.date.slice(0, 7))])].sort().reverse();
  const months = periods.map((period) => {
    const mine = figures.filter((f) => f.period === period), spent = costs.filter((c) => c.date.startsWith(period));
    const of = (k: string) => mine.find((f) => f.key === k)?.value ?? null;
    const revenue = of("revenue_cash"), spend = spent.length ? pence(spent.reduce((n, c) => n + c.net, 0)) : null;
    // A gap is only worked out when both sides are known. A missing cost is not a cost of nothing.
    return { period, so_far: mine.some((f) => f.so_far), figures: Object.fromEntries(mine.map((f) => [f.key, f.value])), revenue, spend, left: revenue !== null && spend !== null ? pence(revenue - spend) : null };
  });
  const by = new Map<string, number>();
  for (const c of costs) by.set(c.category, (by.get(c.category) ?? 0) + c.net);
  return {
    months, costs, labels: Object.fromEntries(figures.map((f) => [f.key, { label: f.label, unit: f.unit }])),
    spend: { total: pence(costs.reduce((n, c) => n + c.net, 0)), by: [...by].map(([category, net]) => ({ category, net: pence(net) })).sort((a, b) => b.net - a.net), from: costs.at(-1)?.date ?? null, to: costs[0]?.date ?? null },
    read_at: figures.reduce<string | null>((last, f) => (!last || f.read_at > last ? f.read_at : last), null), sources: [...new Set([...figures, ...costs].map((x) => x.source))],
  };
}

const amount = (v: unknown, name: string) => { const n = Number(v); if (v === "" || v === null || v === undefined || !Number.isFinite(n) || n < 0 || n > 10_000_000) throw badRequest("invalid_field", `Enter the ${name === "vat" ? "VAT" : "amount before VAT"} in pounds, such as 250 or 99.50`); return pence(n); };

export async function addCost(env: Env, by: string, o: { date: string; what: string; category: string; net: unknown; vat?: unknown }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.date) || Number.isNaN(Date.parse(o.date))) throw badRequest("invalid_field", "date must look like 2026-12-24");
  if (!COST_KINDS.includes(o.category as (typeof COST_KINDS)[number])) throw badRequest("invalid_field", `category must be one of ${COST_KINDS.join(", ")}`);
  const id = uuidv7();
  await brainDb(env).run("INSERT INTO business_costs (id, date, what, category, net, vat, source, added_by, added_at) VALUES (?, ?, ?, ?, ?, ?, 'Added by hand', ?, ?)", [id, o.date, o.what, o.category, amount(o.net, "net"), o.vat === undefined || o.vat === "" ? 0 : amount(o.vat, "vat"), by, nowIso()]);
  // The audit trail is open to everyone who signs in, so it says that a cost was added and not how much.
  await new AuditRepo(new D1Adapter(env.CORE_DB)).log(by, "business.cost_added", "business", id, {});
  return { id };
}

export async function removeCost(env: Env, by: string, id: string) {
  if (!(await brainDb(env).run("DELETE FROM business_costs WHERE id = ?", [id])).changes) throw notFound("Cost not found");
  await new AuditRepo(new D1Adapter(env.CORE_DB)).log(by, "business.cost_removed", "business", id, {});
}

/** One month's figures, sent whole. Sending a month again replaces what it had. */
export async function setFigures(env: Env, by: string, o: { period: string; so_far: boolean; source: string; figures: unknown }) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(o.period)) throw badRequest("invalid_field", "period must look like 2026-12");
  if (!Array.isArray(o.figures) || !o.figures.length || o.figures.length > 100) throw badRequest("invalid_field", "Send between 1 and 100 figures");
  const rows = o.figures.map((f, i) => {
    const value = Number(f?.value);
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(String(f?.key)) || typeof f?.label !== "string" || !f.label.trim() || f.label.length > 80 || typeof f.value !== "number" || !Number.isFinite(value)) throw badRequest("invalid_field", `Figure ${i + 1} needs a key, a label and a number`);
    return [f.key, f.label.trim(), value, typeof f.unit === "string" ? f.unit.slice(0, 5) : null];
  });
  if (new Set(rows.map((r) => r[0])).size !== rows.length) throw badRequest("invalid_field", "Each key can only be sent once");
  await brainDb(env).batch([
    { sql: "DELETE FROM business_figures WHERE period = ?", params: [o.period] },
    { sql: "INSERT INTO business_figures (period, key, label, value, unit, so_far, source, read_at) SELECT ?, json_extract(value,'$[0]'), json_extract(value,'$[1]'), json_extract(value,'$[2]'), json_extract(value,'$[3]'), ?, ?, ? FROM json_each(?)", params: [o.period, o.so_far ? 1 : 0, o.source, nowIso(), JSON.stringify(rows)] },
  ]);
  await new AuditRepo(new D1Adapter(env.CORE_DB)).log(by, "business.figures_set", "business", o.period, {});
  return { period: o.period, saved: rows.length };
}

export interface Named { id: string; brand: string; name: string; year: number | null; category: string | null }
export const namedModels = (db: SqlDb) => db.all<Named>("SELECT id, brand, name, year, category FROM named_models ORDER BY brand, year DESC, name LIMIT 2000");
