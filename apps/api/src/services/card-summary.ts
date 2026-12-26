/** The totals a golfer looks for on a card. Only worked out from complete holes: a gap gives null, never a guess. */
interface Hole { number: number; par: unknown; stroke_index: unknown; length: { value: unknown; unit?: string | null } | null }
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

export function cardSummary(holes: Hole[]) {
  const sum = (list: Hole[], of: (h: Hole) => number | null) => { const v = list.map(of); return list.length && !v.includes(null) ? (v as number[]).reduce((a, b) => a + b, 0) : null; };
  const par = (h: Hole) => num(h.par), len = (h: Hole) => num(h.length?.value);
  const units = new Set(holes.flatMap((h) => (h.length ? [h.length.unit ?? null] : []))), unit = units.size === 1 ? [...units][0]! : null;
  const part = (list: Hole[]) => (list.length ? { par: sum(list, par), length: unit ? sum(list, len) : null } : null);
  const front = holes.filter((h) => h.number <= 9), back = holes.filter((h) => h.number > 9 && h.number <= 18);
  const known = unit ? holes.filter((h) => len(h) !== null) : [], whole = known.length === holes.length && holes.length > 0;
  const pick = (better: (a: number, b: number) => boolean) => (whole ? known.reduce((a, b) => (better(len(b)!, len(a)!) ? b : a)).number : null);
  const all = sum(holes, par);
  return {
    unit, ...(part(holes) ?? { par: null, length: null }), front_nine: part(front), back_nine: part(back),
    par_3s: all === null ? null : holes.filter((h) => par(h) === 3).length, par_4s: all === null ? null : holes.filter((h) => par(h) === 4).length, par_5s: all === null ? null : holes.filter((h) => par(h)! >= 5).length,
    longest_hole: pick((a, b) => a > b), shortest_hole: pick((a, b) => a < b), hardest_hole: holes.find((h) => num(h.stroke_index) === 1)?.number ?? null,
  };
}
