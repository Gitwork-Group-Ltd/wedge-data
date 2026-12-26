/**
 * Handicap strokes, net scores and Stableford, from the published Rules of Handicapping,
 * plus rule-of-thumb "plays like" distances.
 *
 * This does not work out a Handicap Index. Only a golf union or its licensed service issues those.
 */
export * from "./climate.js";
export * from "./holes.js";

export interface TeeRating {
  /** Par of the tees being played, for the holes being played. */
  par: number;
  course_rating: number;
  slope_rating: number;
}

export interface HoleCard {
  number: number;
  par: number;
  stroke_index: number;
}

/** Nearest whole number, with .5 always going up, so -1.5 becomes -1. */
export const roundHalfUp = (n: number): number => Math.floor(n + 0.5 + 1e-9) || 0;

/** Unrounded, because the playing handicap is worked out from the unrounded figure. */
export function exactCourseHandicap(index: number, tee: TeeRating, holes: 9 | 18 = 18): number {
  if (!(tee.slope_rating >= 55 && tee.slope_rating <= 155)) throw new RangeError("slope_rating must be between 55 and 155");
  if (!(index >= -20 && index <= 54)) throw new RangeError("handicap_index must be between -20 and 54");
  const h = holes === 9 ? roundHalfUp((index / 2) * 10) / 10 : index;
  return h * (tee.slope_rating / 113) + (tee.course_rating - tee.par);
}

export const courseHandicap = (index: number, tee: TeeRating, holes: 9 | 18 = 18): number => roundHalfUp(exactCourseHandicap(index, tee, holes));

/** allowance is a share, e.g. 0.95 for individual stroke play. */
export function playingHandicap(index: number, tee: TeeRating, allowance = 1, holes: 9 | 18 = 18): number {
  if (!(allowance > 0 && allowance <= 1)) throw new RangeError("allowance must be above 0 and no more than 1");
  return roundHalfUp(exactCourseHandicap(index, tee, holes) * allowance);
}

/**
 * Strokes received on each hole, in card order. A plus handicap gives strokes back, starting at the easiest hole.
 * Indexes are ranked first, so nine holes with odd indexes only still work.
 */
export function strokesPerHole(handicap: number, holes: Pick<HoleCard, "stroke_index">[]): number[] {
  const n = holes.length;
  if (n === 0) return [];
  if (new Set(holes.map((h) => h.stroke_index)).size !== n) throw new RangeError("every hole needs its own stroke_index");
  const order = holes.map((h, i) => ({ i, si: h.stroke_index })).sort((a, b) => a.si - b.si);
  const each = Math.trunc(handicap / n);
  const left = Math.abs(handicap % n);
  const out = new Array<number>(n).fill(each);
  for (const { i } of handicap >= 0 ? order.slice(0, left) : order.slice(n - left)) out[i]! += Math.sign(handicap);
  return out.map((x) => x || 0);
}

export interface HoleResult extends HoleCard {
  strokes_received: number;
  gross: number | null;
  net: number | null;
  points: number | null;
  /** The most that counts towards a handicap: par, plus 2, plus strokes received. */
  net_double_bogey: number;
}

/** A null gross is a hole not finished. It scores no points and leaves the totals without a net score. */
export function scoreRound(handicap: number, holes: HoleCard[], gross: (number | null)[]) {
  if (gross.length !== holes.length) throw new RangeError("gross needs one entry per hole");
  const received = strokesPerHole(handicap, holes);
  const card: HoleResult[] = holes.map((h, i) => {
    const g = gross[i] ?? null;
    if (g !== null && (!Number.isInteger(g) || g < 1)) throw new RangeError("gross scores must be whole numbers from 1");
    const s = received[i]!;
    return { ...h, strokes_received: s, gross: g, net: g === null ? null : g - s, points: g === null ? null : Math.max(0, 2 + h.par + s - g), net_double_bogey: h.par + 2 + s };
  });
  const complete = card.every((h) => h.gross !== null);
  const sum = (f: (h: HoleResult) => number) => card.reduce((t, h) => t + f(h), 0);
  return {
    holes: card,
    gross: complete ? sum((h) => h.gross!) : null,
    net: complete ? sum((h) => h.net!) : null,
    points: sum((h) => h.points ?? 0),
    adjusted_gross: complete ? sum((h) => Math.min(h.gross!, h.net_double_bogey)) : null,
  };
}

export interface Conditions {
  /** Height of the target minus height of the ball, in metres. */
  rise_m?: number;
  /** Wind speed in metres a second. */
  wind_ms?: number;
  /** Where the wind blows from, and the direction of the shot, in degrees from north. */
  wind_from_deg?: number;
  shot_deg?: number;
  /** Air temperature, and height above sea level. Warm or thin air carries the ball further. */
  temp_c?: number;
  altitude_m?: number;
}

/**
 * How much further the ball carries than at sea level on a 20 degree day, as a percentage. Air density is
 * physics. The share of it that reaches the ball's carry is fitted to Titleist's published rule, 1.16% for
 * each 1,000 feet of height, so it's a rule of thumb for a full shot and too much for a chip.
 */
export function airEffect(tempC: number, altitudeM = 0): number {
  const kelvin = tempC + 273.15;
  const density = (Math.exp(-altitudeM / 8434) * 293.15) / kelvin;
  return Math.round((1 - density) * CARRY_PER_DENSITY * 1000) / 10;
}
const CARRY_PER_DENSITY = 0.0116 / (1 - Math.exp(-304.8 / 8434));

/**
 * Rules of thumb, not physics: a yard longer for each yard of climb, 1% for each mph of headwind
 * and half that back for a tailwind. They have not been checked against real shots.
 */
export const PLAYS_LIKE = { perYardOfRise: 1, headwindPerMph: 0.01, tailwindPerMph: 0.005 } as const;

export function playsLike(yards: number, c: Conditions) {
  const slope = ((c.rise_m ?? 0) / 0.9144) * PLAYS_LIKE.perYardOfRise;
  let wind = 0;
  if (c.wind_ms && c.wind_from_deg !== undefined && c.shot_deg !== undefined) {
    const into = c.wind_ms * 2.23694 * Math.cos(((c.wind_from_deg - c.shot_deg) * Math.PI) / 180);
    wind = yards * into * (into > 0 ? PLAYS_LIKE.headwindPerMph : PLAYS_LIKE.tailwindPerMph);
  }
  const air = c.temp_c === undefined && c.altitude_m === undefined ? 0 : -(yards * airEffect(c.temp_c ?? 20, c.altitude_m)) / 100;
  return { yards, slope_yards: Math.round(slope), wind_yards: Math.round(wind), air_yards: Math.round(air) || 0, plays_like_yards: Math.round(yards + slope + wind + air) };
}
