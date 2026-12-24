/**
 * Equipment checks. Errors block approval. Warnings need a reviewer's reason.
 * The ranges are wide on purpose: they catch typing and reading mistakes, not unusual clubs.
 */
import type { EquipmentCategory } from "./fields.js";
import { fv, type EquipmentSnapshot } from "./snapshot.js";
import type { Issue } from "./validate.js";

const LOFT: Partial<Record<EquipmentCategory, [number, number]>> = {
  driver: [6, 18], fairway_wood: [10, 32], hybrid: [13, 38], irons: [14, 62], wedge: [40, 66], putter: [0, 8],
};
const LENGTH: Partial<Record<EquipmentCategory, [number, number]>> = {
  driver: [42, 48], fairway_wood: [39, 45], hybrid: [36, 43], irons: [33, 42], wedge: [33, 38], putter: [28, 52],
};

export function validateEquipment(s: EquipmentSnapshot): Issue[] {
  const out: Issue[] = [];
  for (const [field, label] of [["brand", "a brand"], ["name", "a model name"], ["category", "a category"]] as const) {
    if (fv(s.fields, field) === null) out.push({ severity: "error", code: "missing_identity", message: `Needs ${label} before it can be published`, path: field });
  }
  const category = fv(s.fields, "category") as EquipmentCategory | null;
  const range = (table: typeof LOFT, field: string, what: string, unit: string) => {
    const r = category ? table[category] : undefined;
    if (!r) return;
    for (const v of s.variants) {
      const n = fv(v.fields, field);
      if (typeof n === "number" && (n < r[0] || n > r[1])) {
        out.push({ severity: "warning", code: `${what}_unusual`, message: `${v.key}: ${what} of ${n}${unit} is unusual for this category (${r[0]} to ${r[1]}${unit})`, path: `variants/${v.key}/${field}` });
      }
    }
  };
  range(LOFT, "loft_deg", "loft", "°");
  // Junior clubs are shorter, so this is a question for the reviewer and not a block.
  range(LENGTH, "length_in", "length", " in");
  const seen = new Map<string, string>();
  for (const v of s.variants) {
    const values = JSON.stringify(Object.keys(v.fields).sort().map((k) => [k, v.fields[k]!.value]));
    const first = seen.get(values);
    if (first) out.push({ severity: "warning", code: "duplicate_variant", message: `${v.key} has the same values as ${first}`, path: `variants/${v.key}` });
    else seen.set(values, v.key);
  }
  return out;
}
