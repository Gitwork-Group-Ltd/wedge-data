/** What a golf course's weather is usually like, month by month, and when it's best to play. */

/** One month's averages over many years, for the area around a course. */
export interface MonthIn {
  /** Average temperature over the whole day, and at the warmest and coolest hour. */
  mean_c: number; high_c: number; low_c: number;
  rain_mm: number; wind_ms: number; wind_from_deg: number | null; frost_days: number;
}
export interface Month extends MonthIn { month: number; daylight_h: number; /** 0 to 100, higher is nicer to play in. */ score: number }

const DAYS = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Hours from sunrise to sunset in the middle of a month. 0 or 24 where the sun doesn't rise or set. */
export function daylightHours(latitude: number, month: number): number {
  const day = DAYS.slice(0, month - 1).reduce((a, b) => a + b, 0) + 15, rad = Math.PI / 180;
  const tilt = Math.asin(0.39795 * Math.cos(0.98563 * (day - 173) * rad));
  const x = (Math.sin(-0.833 * rad) - Math.sin(latitude * rad) * Math.sin(tilt)) / (Math.cos(latitude * rad) * Math.cos(tilt));
  return Math.round((x <= -1 ? 24 : x >= 1 ? 0 : (2 * Math.acos(x)) / rad / 15) * 10) / 10;
}

/**
 * Our own simple score, not a standard: it starts at 100 and loses points for cold, heat, rain, wind,
 * frost and short days. The warmth that counts is the daytime's, halfway between the average and the high.
 */
export function playScore(m: MonthIn, daylight: number, days: number): number {
  const warmth = (m.mean_c + m.high_c) / 2;
  const lost = Math.max(0, 16 - warmth) * 4 + Math.max(0, warmth - 26) * 5 + Math.min(35, (m.rain_mm / days) * 6)
    + Math.max(0, m.wind_ms - 4) * 6 + Math.min(20, m.frost_days * 1.5) + Math.max(0, 11 - daylight) * 4;
  return Math.max(0, Math.round(100 - lost));
}

export function yearOfGolf(latitude: number, months: MonthIn[]): { months: Month[]; best: number[] } {
  const out = months.map((m, i) => { const daylight_h = daylightHours(latitude, i + 1); return { month: i + 1, ...m, daylight_h, score: playScore(m, daylight_h, DAYS[i]!) }; });
  const top = Math.max(...out.map((m) => m.score));
  // Somewhere with no good month at all shouldn't be sold as having one.
  return { months: out, best: top < 35 ? [] : out.filter((m) => m.score >= top - 15).map((m) => m.month) };
}

const NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "May to September", or "November to March" across the new year. */
export function monthsInWords(best: number[]): string {
  if (best.length === 12) return "Any time of year";
  const set = new Set(best), runs: [number, number][] = [];
  for (const m of best) if (!set.has(m === 1 ? 12 : m - 1)) { let end = m; while (set.has((end % 12) + 1)) end = (end % 12) + 1; runs.push([m, end]); }
  return runs.map(([a, b]) => (a === b ? NAMES[a - 1]! : `${NAMES[a - 1]} ${(b - a + 12) % 12 === 1 ? "and" : "to"} ${NAMES[b - 1]}`)).join(", ");
}
