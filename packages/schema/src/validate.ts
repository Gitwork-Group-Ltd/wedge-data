/**
 * Course validation. Errors block approval. Warnings need a reviewer's reason.
 * Works on a plain "card" so it can run on a published snapshot or on a candidate
 * built from approved claims. Missing values are null and are never treated as 0.
 */
import type { LengthUnit } from "./fields.js";

export interface CardHoleTee {
  tee_set_id: string;
  par: number | null;
  stroke_index: number | null;
  length: number | null;
  unit: LengthUnit | null;
}

export interface CardHole {
  number: number;
  par: number | null;
  tees: CardHoleTee[];
}

export interface CardTeeSet {
  id: string;
  name: string | null;
  par_total: number | null;
  length_total: number | null;
  unit: LengthUnit | null;
  course_rating: number | null;
  slope_rating: number | null;
}

export interface CourseCard {
  holes_count: number | null;
  par_total: number | null;
  tee_sets: CardTeeSet[];
  holes: CardHole[];
}

export type Severity = "error" | "warning";

export interface Issue {
  severity: Severity;
  code: string;
  message: string;
  path: string;
}

export const SLOPE_MIN = 55;
export const SLOPE_MAX = 155;
export const MAPPED_LENGTH_TOLERANCE_YARDS = 25;

const YARDS_PER_METRE = 1.0936133;

export function toYards(length: number, unit: LengthUnit): number {
  return unit === "metres" ? length * YARDS_PER_METRE : length;
}

/** Plausible single-hole lengths in yards, by par. Outside is a warning, not an error. */
const HOLE_YARDS: Record<number, [number, number]> = {
  3: [50, 300],
  4: [200, 560],
  5: [380, 720],
  6: [550, 900],
};

function isPermutation(values: number[], n: number): boolean {
  if (values.length !== n) return false;
  const s = new Set(values);
  if (s.size !== n) return false;
  for (let i = 1; i <= n; i++) if (!s.has(i)) return false;
  return true;
}

/**
 * Stroke index patterns accepted for a 9-hole card:
 *   1..9, odd 1..17 (front-nine style) or even 2..18 (back-nine style).
 * For 18 holes: a permutation of 1..18. Other counts: a permutation of 1..n.
 */
export function strokeIndexPatternOk(values: number[], holes: number): boolean {
  if (holes === 9 && values.length === 9) {
    const sorted = [...values].sort((a, b) => a - b);
    const odd = [1, 3, 5, 7, 9, 11, 13, 15, 17];
    const even = [2, 4, 6, 8, 10, 12, 14, 16, 18];
    const eq = (a: number[], b: number[]) => a.every((v, i) => v === b[i]);
    return isPermutation(values, 9) || eq(sorted, odd) || eq(sorted, even);
  }
  return isPermutation(values, holes);
}

export function validateCourse(card: CourseCard): Issue[] {
  const issues: Issue[] = [];
  const add = (severity: Severity, code: string, message: string, path: string) =>
    issues.push({ severity, code, message, path });

  const n = card.holes_count;
  const numbers = card.holes.map((h) => h.number);

  // Hole numbers
  const seen = new Set<number>();
  for (const num of numbers) {
    if (seen.has(num)) add("error", "HOLE_NUMBER_DUPLICATE", `Hole ${num} appears more than once`, `holes.${num}`);
    seen.add(num);
    if (!Number.isInteger(num) || num < 1 || (n !== null && num > n)) {
      add("error", "HOLE_NUMBER_RANGE", `Hole number ${num} is outside 1 to ${n ?? "?"}`, `holes.${num}`);
    }
  }
  if (n !== null && card.holes.length > 0 && card.holes.length !== n) {
    add("warning", "HOLE_COUNT_INCOMPLETE", `${card.holes.length} of ${n} holes have data`, "holes");
  }

  // Par totals: course level
  const holePars = card.holes.map((h) => h.par);
  if (card.par_total !== null && n !== null && holePars.length === n && holePars.every((p) => p !== null)) {
    const sum = (holePars as number[]).reduce((a, b) => a + b, 0);
    if (sum !== card.par_total) {
      add("error", "PAR_TOTAL_MISMATCH", `Hole pars add up to ${sum}, but course par is ${card.par_total}`, "par_total");
    }
  }
  for (const h of card.holes) {
    if (h.par !== null && (h.par < 3 || h.par > 6)) {
      add("warning", "HOLE_PAR_UNUSUAL", `Hole ${h.number} has par ${h.par}`, `holes.${h.number}.par`);
    }
  }

  // Per tee set
  for (const ts of card.tee_sets) {
    const label = ts.name ?? ts.id;
    const base = `tee_sets.${ts.id}`;
    if (ts.slope_rating !== null && (ts.slope_rating < SLOPE_MIN || ts.slope_rating > SLOPE_MAX)) {
      add("error", "SLOPE_RANGE", `${label}: slope ${ts.slope_rating} is outside ${SLOPE_MIN} to ${SLOPE_MAX}`, `${base}.slope_rating`);
    }
    if (ts.course_rating !== null && (ts.course_rating < 20 || ts.course_rating > 85)) {
      add("warning", "RATING_UNUSUAL", `${label}: course rating ${ts.course_rating} looks unusual`, `${base}.course_rating`);
    }

    const rows = card.holes
      .map((h) => ({ number: h.number, holePar: h.par, t: h.tees.find((t) => t.tee_set_id === ts.id) }))
      .filter((r) => r.t !== undefined) as { number: number; holePar: number | null; t: CardHoleTee }[];

    // Stroke index
    const sis = rows.map((r) => r.t.stroke_index).filter((v): v is number => v !== null);
    const siHoles = n ?? rows.length;
    if (sis.length > 0) {
      const dup = sis.filter((v, i) => sis.indexOf(v) !== i);
      if (dup.length > 0) {
        add("error", "SI_DUPLICATE", `${label}: stroke index ${[...new Set(dup)].join(", ")} used more than once`, `${base}.stroke_index`);
      } else if (sis.length === siHoles) {
        if (!strokeIndexPatternOk(sis, siHoles)) {
          add("error", "SI_PATTERN", `${label}: stroke indexes are not a valid set for ${siHoles} holes`, `${base}.stroke_index`);
        }
      } else {
        add("warning", "SI_INCOMPLETE", `${label}: ${sis.length} of ${siHoles} stroke indexes present`, `${base}.stroke_index`);
      }
      const maxSi = siHoles === 9 ? 18 : siHoles;
      for (const r of rows) {
        const si = r.t.stroke_index;
        if (si !== null && (si < 1 || si > maxSi)) {
          add("error", "SI_RANGE", `${label}: hole ${r.number} stroke index ${si} is outside 1 to ${maxSi}`, `${base}.holes.${r.number}.stroke_index`);
        }
      }
    }

    // Par total per tee set
    const teePars = rows.map((r) => r.t.par ?? r.holePar);
    if (ts.par_total !== null && n !== null && teePars.length === n && teePars.every((p) => p !== null)) {
      const sum = (teePars as number[]).reduce((a, b) => a + b, 0);
      if (sum !== ts.par_total) {
        add("error", "TEE_PAR_TOTAL_MISMATCH", `${label}: hole pars add up to ${sum}, but tee par is ${ts.par_total}`, `${base}.par_total`);
      }
    }

    // Yardages
    let lengthSum = 0;
    let lengthCount = 0;
    let unitMismatch = false;
    for (const r of rows) {
      if (r.t.length === null || r.t.unit === null) continue;
      if (ts.unit !== null && r.t.unit !== ts.unit) unitMismatch = true;
      lengthSum += toYards(r.t.length, r.t.unit);
      lengthCount++;
      const par = r.t.par ?? r.holePar;
      const band = par !== null ? HOLE_YARDS[par] : undefined;
      const yards = toYards(r.t.length, r.t.unit);
      if (band && (yards < band[0] || yards > band[1])) {
        add("warning", "HOLE_LENGTH_UNUSUAL", `${label}: hole ${r.number} is ${Math.round(yards)} yards for a par ${par}`, `${base}.holes.${r.number}.length`);
      }
    }
    if (unitMismatch) {
      add("warning", "UNIT_MIXED", `${label}: hole lengths use a different unit from the tee total`, `${base}.unit`);
    }
    if (ts.length_total !== null && ts.unit !== null && n !== null && lengthCount === n) {
      const total = toYards(ts.length_total, ts.unit);
      if (Math.abs(total - lengthSum) > Math.max(10, n * 1)) {
        add("error", "TEE_LENGTH_TOTAL_MISMATCH", `${label}: hole lengths add up to ${Math.round(lengthSum)} yards, but the total is ${Math.round(total)}`, `${base}.length_total`);
      }
    }
  }

  return issues;
}

/**
 * Mapped length check (OSM or other geometry against the card). Always a warning:
 * mapped hole lines rarely start at a specific tee. See DECISIONS.md.
 */
export function checkMappedLength(
  holeNumber: number,
  cardYards: number,
  mappedYards: number,
  teeLabel: string,
): Issue | null {
  const diff = Math.abs(cardYards - mappedYards);
  if (diff <= MAPPED_LENGTH_TOLERANCE_YARDS) return null;
  return {
    severity: "warning",
    code: "MAPPED_LENGTH_DIFF",
    message: `${teeLabel}: hole ${holeNumber} card says ${Math.round(cardYards)} yards, map says ${Math.round(mappedYards)}`,
    path: `holes.${holeNumber}.length`,
  };
}

export function hasErrors(issues: Issue[]): boolean {
  return issues.some((i) => i.severity === "error");
}
