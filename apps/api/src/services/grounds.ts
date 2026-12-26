/** The land a course sits on: its outline, its size and where the gates are. Also which course somebody is standing on. */
import { distanceM, keyWords, similarity } from "@hub/matching";
import type { SqlDb } from "../lib/db.js";
import { parsePoint, venuesNear } from "./lookup.js";
import { blockOf, readBlock, SIDE } from "./places.js";

export const GROUNDS = "OS Open Greenspace";
/** A loop of points in hundred-thousandths of a degree: latitude and longitude of the first, then the step to each one after. */
export type Loop = number[];
/**
 * Other countries' maps come the same way, each under its own source. Only the British one has gates.
 * These are the ones with every course on them. A point off all the land there isn't on a course; elsewhere we can't say.
 */
const WHOLE: Record<string, string> = { [GROUNDS]: "GB", "BD TOPO (France)": "FR", "TOP10NL (Netherlands)": "NL", "LIPAS (Finland)": "FI" };
/** Name on the map, hectares, each piece of land as its outside loop then any holes in it, gates as [latitude, longitude, 1 for cars], and the year it was drawn if that's long ago. */
export type Ground = [name: string | null, hectares: number, pieces: Loop[][], gates: [number, number, 0 | 1][], drawn?: number];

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

/** Older maps sit apart and are only asked when the newer one has nothing. They also meet it at the border, where one square can only have one source. */
async function firstOf(db: SqlDb, lat: number, lon: number, pick: (all: Ground[]) => Ground | null) {
  for (const kind of ["grounds", "grounds_old"] as const) {
    const b = await readBlock<Ground[]>(db, kind, blockOf(SIDE.grounds, lat, lon)), g = b && pick(b.data);
    if (g) return { b, g };
  }
  return null;
}

export async function groundsAt(db: SqlDb, name: string, lat: number, lon: number) {
  const found = await firstOf(db, lat, lon, (all) => groundOf(all, name, lat, lon));
  if (!found) return null;
  const { b, g } = found;
  return {
    hectares: g[1], source: b.credit.name, drawn: g[4] ?? null,
    /** GeoJSON, so longitude comes first. */
    outline: { type: "MultiPolygon" as const, coordinates: g[2].map((piece) => piece.map((l) => points(l).map(([a, o]) => [o, a]))) },
    entrances: g[3].map(([latitude, longitude, car]) => ({ latitude, longitude, by_car: car === 1 })), credit: b.credit,
  };
}

/** Which course somebody is on. `on_course` is null where we can't say, and the nearest venues are given instead. */
export async function whereAmI(db: SqlDb, at: string, live: string) {
  const p = parsePoint(at, "at");
  const [found, near] = await Promise.all([firstOf(db, p.lat, p.lon, (all) => all.filter((g) => isOn(g, p.lat, p.lon)).sort((x, y) => x[1] - y[1])[0] ?? null), venuesNear(db, p, 5, 20, live)]);
  // A square on a border covers next door as well, so the nearest venue has to be in the map's own country.
  const off = found ? null : await readBlock<Ground[]>(db, "grounds", blockOf(SIDE.grounds, p.lat, p.lon));
  const map = found?.b ?? (off && near[0] && WHOLE[off.credit.name] === near[0].country_code ? off : null);
  const here = found ? near.filter((v) => groundOf(found.b.data, v.name ?? "", v.latitude, v.longitude) === found.g) : [];
  return {
    on_course: map && found !== null, venue_id: here.length === 1 ? here[0]!.id : null,
    venues: (here.length ? here : near.slice(0, 5)).map(({ id, name, english_name, distance_m }) => ({ venue_id: id, name, english_name, distance_m })),
    attribution: map ? [map.credit] : [],
  };
}
