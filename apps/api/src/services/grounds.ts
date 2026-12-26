/** The land a course sits on: its outline, its size and where the gates are. Also which course somebody is standing on. */
import { distanceM, keyWords, similarity } from "@hub/matching";
import type { SqlDb } from "../lib/db.js";
import { parsePoint, venuesNear } from "./lookup.js";
import { blockOf, readBlock, SIDE } from "./places.js";

export const GROUNDS = "OS Open Greenspace";
/** A loop of points in hundred-thousandths of a degree: latitude and longitude of the first, then the step to each one after. */
export type Loop = number[];
/** Other countries' maps come the same way, each under its own source: BD TOPO (France), TOP10NL (Netherlands) and LIPAS (Finland). Only the British one has gates. */
/** Name on the map, hectares, each piece of land as its outside loop then any holes in it, and gates as [latitude, longitude, 1 for cars]. */
export type Ground = [name: string | null, hectares: number, pieces: Loop[][], gates: [number, number, 0 | 1][]];

export function points(loop: Loop): [number, number][] {
  const out: [number, number][] = [];
  let a = 0, o = 0;
  for (let i = 0; i + 1 < loop.length; i += 2) { a += loop[i]!; o += loop[i + 1]!; out.push([a / 1e5, o / 1e5]); }
  return out;
}
/** Whether a point is inside a loop, by counting the sides crossed on the way out. */
function inLoop(loop: Loop, lat: number, lon: number): boolean {
  let inside = false;
  const p = points(loop);
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [a, o] = p[i]!, [b, q] = p[j]!;
    if (a > lat !== b > lat && lon < ((q - o) * (lat - a)) / (b - a) + o) inside = !inside;
  }
  return inside;
}
export const isOn = (g: Ground, lat: number, lon: number) => g[2].some(([outside, ...holes]) => inLoop(outside!, lat, lon) && !holes.some((h) => inLoop(h, lat, lon)));

/** Metres to the nearest side. A corner can be hundreds of metres off when the side itself is right there. */
function metresTo(g: Ground, lat: number, lon: number): number {
  const k = Math.cos((lat * Math.PI) / 180);
  let best = Infinity;
  for (const [outside] of g[2]) {
    const p = points(outside!);
    for (let i = 1; i < p.length; i++) {
      const [a, o] = p[i - 1]!, [b, q] = p[i]!, dx = (q - o) * k, dy = b - a, len = dx * dx + dy * dy;
      const t = len ? Math.max(0, Math.min(1, ((lon - o) * k * dx + (lat - a) * dy) / len)) : 0;
      best = Math.min(best, distanceM({ lat, lon }, { lat: a + t * dy, lon: o + t * (q - o) }));
    }
  }
  return best;
}

const EXTRA = new Set("golf club course links park the and of at hotel resort spa country centre center complex leisure municipal public driving range golfing society ltd limited gc".split(" "));
/** "Golf d'Albi" is the golf course at Albi, not at "dalbi". One name's own words all have to be in the other. Wimbledon Common and Royal Wimbledon are neighbours, not the same club. */
export function sameClub(a: string, b: string): boolean {
  const [few, many] = [a, b].map((s) => keyWords(s.replace(/(^|[\s-])[dl]['’]/gi, "$1")).filter((w) => !EXTRA.has(w) && !/^\d+$/.test(w))).sort((x, y) => x.length - y.length) as [string[], string[]];
  return few.length > 0 && few.every((w) => many.some((m) => similarity(w, m) >= 0.85));
}
/** How far a venue's pin can be from its own land: a clubhouse is often over the road, and some pins are only for the village. */
const BY_NAME_M = 1200, BY_PLACE_M = 60;
/** The land a venue is on. Off it, the name has to agree, or the map has no name and it's right beside. */
export function groundOf(all: Ground[], name: string, lat: number, lon: number): Ground | null {
  const on = all.filter((g) => isOn(g, lat, lon)).sort((a, b) => a[1] - b[1])[0];
  if (on) return on;
  return all.map((g) => ({ g, m: metresTo(g, lat, lon) })).filter(({ g, m }) => (g[0] ? m <= BY_NAME_M && sameClub(name, g[0]) : m <= BY_PLACE_M)).sort((a, b) => a.m - b.m)[0]?.g ?? null;
}

export async function groundsAt(db: SqlDb, name: string, lat: number, lon: number) {
  const b = await readBlock<Ground[]>(db, "grounds", blockOf(SIDE.grounds, lat, lon));
  const g = b && groundOf(b.data, name, lat, lon);
  if (!g) return null;
  return {
    hectares: g[1], source: b.credit.name,
    /** GeoJSON, so longitude comes first. */
    outline: { type: "MultiPolygon" as const, coordinates: g[2].map((piece) => piece.map((l) => points(l).map(([a, o]) => [o, a]))) },
    entrances: g[3].map(([latitude, longitude, car]) => ({ latitude, longitude, by_car: car === 1 })), credit: b.credit,
  };
}

/** Which course somebody is on. `on_course` is null where we hold no outlines, and the nearest venues are given instead. */
export async function whereAmI(db: SqlDb, at: string, live: string) {
  const p = parsePoint(at, "at");
  const [b, near] = await Promise.all([readBlock<Ground[]>(db, "grounds", blockOf(SIDE.grounds, p.lat, p.lon)), venuesNear(db, p, 5, 20, live)]);
  const on = b?.data.filter((g) => isOn(g, p.lat, p.lon)).sort((x, y) => x[1] - y[1])[0] ?? null;
  const here = on ? near.filter((v) => groundOf(b!.data, v.name ?? "", v.latitude, v.longitude) === on) : [];
  return {
    on_course: b ? on !== null : null, venue_id: here.length === 1 ? here[0]!.id : null,
    venues: (here.length ? here : near.slice(0, 5)).map(({ id, name, english_name, distance_m }) => ({ venue_id: id, name, english_name, distance_m })),
    attribution: b ? [b.credit] : [],
  };
}
