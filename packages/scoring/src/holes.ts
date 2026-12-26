/**
 * What a mapped hole is like to play, worked out from OpenStreetMap shapes: length from each tee, which way it
 * goes, where it bends, the size of the green, and the bunkers and water in play. Worked out when asked for and never
 * stored, so it stays part of the OpenStreetMap layer and its licence. Lengths are measured, not taken from a card.
 */
export type Pt = [x: number, y: number];
export interface MapHoleIn { n: number | null; ref: string | null; par: number | null; si: number | null; course: string | null; line: string }
export interface HoleGuide {
  n: number | null; ref: string | null; course: string | null; par: number | null; si: number | null;
  /** Along the line of play. */
  length_m: number;
  /** From the middle of each tee, longest first. Tees close together count once. */
  tees_m: number[];
  /** Compass bearing from tee to green, for working out the wind. */
  bearing: number;
  dogleg: { way: "left" | "right"; degrees: number; at_m: number } | null;
  green: { area_m2: number; depth_m: number; width_m: number } | null;
  bunkers: { fairway: number; green: number };
  /** Nearest water to the line of play. `carry_m` is how far it is to clear it, when the hole plays over it. */
  water: { from_m: number; carry_m: number | null } | null;
  /** Metres the green is above the tee. Null when the ground height isn't known. */
  climb_m: number | null;
}

/** Undoes the encoded line format: latitude, longitude pairs to 5 decimal places. */
export function decodeLine(s: string): Pt[] {
  const out: Pt[] = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => { let b = 0, shift = 0, v = 0; do { b = s.charCodeAt(i++) - 63; v |= (b & 31) << shift; shift += 5; } while (b >= 32 && i < s.length); return v & 1 ? ~(v >> 1) : v >> 1; };
  while (i < s.length) { lat += next(); lon += next(); out.push([lat / 1e5, lon / 1e5]); }
  return out;
}

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const middle = (r: Pt[]): Pt => { const n = r.length || 1; return [r.reduce((t, p) => t + p[0], 0) / n, r.reduce((t, p) => t + p[1], 0) / n]; };
const area = (r: Pt[]) => Math.abs(r.reduce((t, p, i) => { const q = r[(i + 1) % r.length]!; return t + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
const inside = (p: Pt, r: Pt[]) => { let on = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i]!, b = r[j]!; if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) on = !on; } return on; };

interface Line { pts: Pt[]; at: number[]; length: number }
const measure = (pts: Pt[]): Line => { const at = [0]; for (let i = 1; i < pts.length; i++) at.push(at[i - 1]! + dist(pts[i - 1]!, pts[i]!)); return { pts, at, length: at.at(-1)! }; };
/** The point this far along. */
const along = (l: Line, m: number): Pt => { let i = 1; while (i < l.pts.length - 1 && l.at[i]! < m) i++; const a = l.pts[i - 1]!, b = l.pts[i]!, d = l.at[i]! - l.at[i - 1]!, t = d ? Math.min(1, Math.max(0, (m - l.at[i - 1]!) / d)) : 0; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
/** How far off the line a point is, and how far along it. */
function near(l: Line, p: Pt): { off: number; at: number } {
  let best = { off: Infinity, at: 0 };
  for (let i = 1; i < l.pts.length; i++) {
    const a = l.pts[i - 1]!, b = l.pts[i]!, dx = b[0] - a[0], dy = b[1] - a[1], d2 = dx * dx + dy * dy, t = d2 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / d2)) : 0;
    const off = dist(p, [a[0] + dx * t, a[1] + dy * t]);
    if (off < best.off) best = { off, at: l.at[i - 1]! + Math.sqrt(d2) * t };
  }
  return best;
}
type Box = [x0: number, y0: number, x1: number, y1: number];
const box = (r: Pt[]): Box => r.reduce<Box>((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
const apart = (a: Box, b: Box, m: number) => a[0] > b[2] + m || b[0] > a[2] + m || a[1] > b[3] + m || b[1] > a[3] + m;
const heading = (a: Pt, b: Pt) => (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI;
const turn = (from: number, to: number) => ((to - from + 540) % 360) - 180;

export function guideFor(holes: MapHoleIn[], shapes: Record<string, string[] | undefined>, climbs: (number | null)[] | null = null): HoleGuide[] {
  const raw = holes.map((h) => decodeLine(h.line));
  const first = raw.find((l) => l.length)?.[0];
  if (!first) return [];
  // Metres east and north of the first tee. Flat is near enough across one golf course.
  const kx = 111_320 * Math.cos((first[0] * Math.PI) / 180), ky = 110_574;
  const flat = (l: Pt[]): Pt[] => l.map(([la, lo]) => [(lo - first[1]) * kx, (la - first[0]) * ky]);
  const lines = raw.map((l) => measure(flat(l)));
  const rings = (k: string) => (shapes[k] ?? []).map((s) => flat(decodeLine(s))).filter((r) => r.length >= 3).map((r) => ({ r, c: middle(r), b: box(r) }));
  const boxes = lines.map((l) => box(l.pts));
  const greens = rings("green"), tees = rings("tee"), bunkers = rings("bunker"), water = rings("water");
  const usable = (l: Line) => l.pts.length >= 2 && l.length >= 40 && l.length <= 800;
  /** The one hole a shape belongs to: the line it's closest to. */
  const owner = (p: Pt, max: number) => { let best = -1, off = max, at = 0; lines.forEach((l, i) => { if (!usable(l) || apart(boxes[i]!, [...p, ...p], max)) return; const n = near(l, p); if (n.off < off) { best = i; off = n.off; at = n.at; } }); return { hole: best, off, at }; };
  const bunkersOf = bunkers.map((b) => ({ ...b, ...owner(b.c, 50) }));

  return holes.map((h, i) => {
    const l = lines[i]!, base = { n: h.n, ref: h.ref, course: h.course, par: h.par, si: h.si };
    if (!usable(l)) return { ...base, length_m: Math.round(l.length), tees_m: [], bearing: 0, dogleg: null, green: null, bunkers: { fairway: 0, green: 0 }, water: null, climb_m: null };
    const start = l.pts[0]!, end = l.pts.at(-1)!;

    // A tee is on or beside the first part of the line, or behind its start, and closer to this hole's tee than to any other's.
    const from: number[] = [];
    for (const t of tees) {
      if (apart(boxes[i]!, t.b, 60)) continue;
      const n = near(l, t.c), back = dist(t.c, start);
      if (n.off > 45 || n.at > l.length * 0.45 || (n.at === 0 && back > 60)) continue;
      if (lines.some((o, j) => j !== i && usable(o) && dist(t.c, o.pts[0]!) < Math.min(back, 40) && dist(t.c, o.pts[0]!) < n.off)) continue;
      from.push(n.at > 0 ? l.length - n.at : l.length + Math.max(0, -((t.c[0] - start[0]) * (l.pts[1]![0] - start[0]) + (t.c[1] - start[1]) * (l.pts[1]![1] - start[1])) / (dist(l.pts[1]!, start) || 1)));
    }
    const tees_m: number[] = [];
    for (const m of from.map(Math.round).sort((a, b) => b - a)) if (!tees_m.length || tees_m.at(-1)! - m >= 9) tees_m.push(m);

    // One bend: compare the way it sets off with the way it finishes, and find where it turns most.
    let dogleg: HoleGuide["dogleg"] = null;
    if ((h.par ?? 4) > 3 && l.pts.length > 2) {
      const angle = turn(heading(start, along(l, l.length * 0.4)), heading(along(l, l.length * 0.65), end));
      let at = 0, most = 0;
      for (let k = 1; k < l.pts.length - 1; k++) { const a = Math.abs(turn(heading(l.pts[k - 1]!, l.pts[k]!), heading(l.pts[k]!, l.pts[k + 1]!))); if (a > most) { most = a; at = l.at[k]!; } }
      if (Math.abs(angle) >= 20 && Math.abs(angle) <= 120) dogleg = { way: angle < 0 ? "left" : "right", degrees: Math.round(Math.abs(angle) / 5) * 5, at_m: Math.round(at) };
    }

    const g = greens.filter((x) => dist(x.c, end) < 45 || inside(end, x.r)).sort((a, b) => dist(a.c, end) - dist(b.c, end))[0];
    let green: HoleGuide["green"] = null;
    if (g) {
      const way = heading(along(l, Math.max(0, l.length - 60)), end) * (Math.PI / 180), u: Pt = [Math.sin(way), Math.cos(way)];
      const span = (v: Pt) => { const s = g.r.map((p) => p[0] * v[0] + p[1] * v[1]); return Math.max(...s) - Math.min(...s); };
      const size = area(g.r);
      if (size >= 60 && size <= 3_000) green = { area_m2: Math.round(size), depth_m: Math.round(span(u)), width_m: Math.round(span([u[1], -u[0]])) };
    }
    const mine = bunkersOf.filter((b) => b.hole === i), target = g?.c ?? end, reach = g ? Math.sqrt(area(g.r) / Math.PI) + 25 : 35;
    const beside = mine.filter((b) => dist(b.c, target) <= reach).length;

    let wet: HoleGuide["water"] = null;
    for (const w of water) {
      if (apart(boxes[i]!, w.b, 25)) continue;
      let over: [number, number] | null = null, close: number | null = null;
      // Stepping along the line finds where it goes over water, and where water is within 25 metres of it.
      for (let m = 0; m <= l.length; m += 6) {
        const p = along(l, m);
        if (inside(p, w.r)) over = over ? [over[0], m] : [m, m];
        else if (close === null && w.r.some((q) => dist(p, q) < 25)) close = m;
      }
      const at = Math.min(over?.[0] ?? Infinity, close ?? Infinity);
      if (at !== Infinity && (!wet || at < wet.from_m)) wet = { from_m: Math.round(at), carry_m: over ? Math.round(over[1]) : null };
    }
    return {
      ...base, length_m: Math.round(l.length), tees_m, bearing: Math.round((heading(start, end) + 360) % 360), dogleg, green,
      bunkers: { fairway: mine.length - beside, green: beside }, water: wet, climb_m: climbs?.[i] ?? null,
    };
  });
}

/** The holes in the order they're played, with a total when there's a par for every one. */
export function summary(g: HoleGuide[]): { holes: number; par: number | null; length_m: number; hardest: number | null } {
  const par = g.length && g.every((h) => h.par) ? g.reduce((t, h) => t + h.par!, 0) : null;
  return { holes: g.length, par, length_m: g.reduce((t, h) => t + h.length_m, 0), hardest: g.find((h) => h.si === 1)?.n ?? null };
}
