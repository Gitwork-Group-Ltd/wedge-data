/** Every model and every club in it, for the Equipment page. What's live comes from its published version, the rest from what's waiting. */
import type { SqlDb } from "../lib/db.js";
import type { Named } from "./business.js";
import { normaliseName } from "../lib/normalise.js";
import { PUBLISHABLE } from "./triage.js";

type Values = Record<string, string | number | null>;
export interface Club { model_id: string; key: string; values: Values }
export interface Model { id: string; brand: string | null; name: string | null; category: string | null; model_year: number | null; status: string; natural_key: string; family: string | null; version: number | null; published_at: string | null; variants: number; waiting: 0 | 1; /** Only a name on Wedge's own list so far. */ named?: true }
const MOST = 1000;

/** Adds the clubs on Wedge's own list. Where we already hold the model, the list only fills in its year. */
export function withNamed(held: Model[], named: Named[], q: string): Model[] {
  const key = (brand: string | null, name: string | null) => normaliseName(`${brand ?? ""} ${name ?? ""}`);
  const have = new Map(held.map((m) => [key(m.brand, m.name), m]));
  const words = normaliseName(q).split(" ").filter(Boolean);
  const extra: Model[] = [];
  for (const n of named) {
    const k = key(n.brand, n.name), m = have.get(k);
    if (m) { m.model_year ??= n.year; continue; }
    if (words.every((w) => k.includes(w))) extra.push({ id: `named:${n.id}`, brand: n.brand, name: n.name, category: n.category, model_year: n.year, status: "named", natural_key: n.id, family: null, version: null, published_at: null, variants: 0, waiting: 0, named: true });
  }
  return [...held, ...extra];
}

export async function listClubs(db: SqlDb, q: string): Promise<{ equipment: Model[]; clubs: Club[] }> {
  const words = normaliseName(q).split(" ").filter(Boolean).slice(0, 8);
  // Unpublished models are found by their identity key, because their values aren't approved yet.
  const models = await db.all<Omit<Model, "variants">>(
    `SELECT m.id, m.brand, m.name, m.category, m.model_year, m.status, m.natural_key, (SELECT s.family FROM model_sorts s WHERE s.model_id = m.id) AS family, p.version, p.published_at,
       EXISTS (SELECT 1 FROM proposals p WHERE p.root_type = 'equipment' AND p.root_id = m.id AND p.state = 'needs_review' AND ${PUBLISHABLE}) AS waiting
     FROM equipment_models m LEFT JOIN published_heads h ON h.root_type = 'equipment' AND h.root_id = m.id LEFT JOIN publications p ON p.id = h.publication_id
     WHERE 1 = 1 ${words.map(() => "AND (m.normalised_name LIKE ? OR m.natural_key LIKE ?)").join(" ")} ORDER BY m.natural_key LIMIT ${MOST}`,
    words.flatMap((w) => [`%${w}%`, `%${w}%`]));
  const pick = (from: string) => `(SELECT json_group_object(f.key, json_extract(f.value, '$.value')) FROM json_each(${from}, '$.fields') f)`;
  const live = JSON.stringify(models.filter((m) => m.version).map((m) => m.id)), held = JSON.stringify(models.filter((m) => !m.version).map((m) => m.id));
  const [published, waiting] = await Promise.all([
    db.all<{ model_id: string; key: string; f: string }>(
      `SELECT h.root_id AS model_id, json_extract(v.value, '$.key') AS key, ${pick("v.value")} AS f
       FROM published_heads h JOIN publications p ON p.id = h.publication_id JOIN json_each(p.snapshot_json, '$.variants') v WHERE h.root_type = 'equipment' AND h.root_id IN (SELECT value FROM json_each(?))`, [live]),
    // The newest proposal for each model, the same one its own page shows.
    db.all<{ model_id: string; key: string | null; f: string }>(
      `SELECT p.root_id AS model_id, v.key, json_group_object(c.field, json_extract(c.value_json, '$')) AS f
       FROM proposals p JOIN claims c ON c.proposal_id = p.id AND c.status <> 'rejected' LEFT JOIN equipment_variants v ON v.id = c.entity_id AND c.entity_type = 'equipment_variant'
       WHERE p.root_type = 'equipment' AND p.state = 'needs_review' AND p.root_id IN (SELECT value FROM json_each(?))
         AND p.id = (SELECT o.id FROM proposals o WHERE o.root_type = 'equipment' AND o.root_id = p.root_id AND o.state = 'needs_review' ORDER BY o.created_at DESC, o.id DESC LIMIT 1)
       GROUP BY p.root_id, c.entity_id`, [held]),
  ]);
  const clubs: Club[] = [], names = new Map<string, Values>(), n = new Map<string, number>();
  for (const r of [...published, ...waiting]) {
    const values = JSON.parse(r.f) as Values;
    if (r.key === null) names.set(r.model_id, values);
    else { clubs.push({ model_id: r.model_id, key: r.key, values }); n.set(r.model_id, (n.get(r.model_id) ?? 0) + 1); }
  }
  return {
    clubs,
    equipment: models.map((m) => { const v = m.version ? undefined : names.get(m.id); return { ...m, brand: m.brand ?? (v?.brand as string) ?? null, name: m.name ?? (v?.name as string) ?? null, category: m.category ?? (v?.category as string) ?? null, model_year: m.model_year ?? (v?.model_year as number) ?? null, variants: n.get(m.id) ?? 0 }; }),
  };
}
