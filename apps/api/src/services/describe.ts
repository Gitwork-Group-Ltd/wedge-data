/**
 * A few plain sentences about a venue, for the app to show. Written by code from facts we hold and credit, so
 * nothing is made up, and it says less when we know less. Nothing from the provider or OpenStreetMap goes in.
 */
import type { SqlDb } from "../lib/db.js";
import { plainCourse, shortCourse } from "./organise.js";
import { placeOf } from "./places.js";
import { SOURCE, tournamentsAt, type Tournament } from "./tournaments.js";

type Place = Awaited<ReturnType<typeof placeOf>>;
export interface Known { name: string; english_name?: string | null; country_code: string | null; region: string | null; locality: string | null; holes_total: number | null; designer: string | null; opened_year: number | null; kind: string | null; par: number | null }

const KIND: Record<string, string> = { range: "a driving range", indoor: "an indoor golf venue", mini_golf: "a mini golf course", shop_or_lessons: "a golf shop or coach" };
const names = new Intl.DisplayNames(["en-GB"], { type: "region" });
const THE = /^(United|Netherlands|Czech Republic|Philippines|Bahamas|Isle of Man|Dominican Republic|Cayman|Faroe|Gambia)/;
export const countryName = (code: string | null) => { try { const n = code && names.of(code); return n && n !== code ? (THE.test(n) ? `the ${n}` : n) : null; } catch { return null; } };
const list = (x: string[]) => (x.length < 2 ? x.join("") : `${x.slice(0, -1).join(", ")} and ${x.at(-1)}`);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const lie = (m: number) => (m < 10 ? "flat" : m < 25 ? "gently rolling" : m < 60 ? "hilly" : "very hilly");
const about = (n: number) => (n < 10 ? n : Math.round(n));

/** The sentences, each on one subject, in the order worth reading. */
export function describe(v: Known, place: Partial<Pick<Place, "altitude_m" | "relief_m" | "setting" | "climate" | "nearby">> | null, played: Pick<Tournament, "series" | "name" | "year">[]): string[] {
  const out: string[] = [];
  const course = v.kind === "course" || ((v.kind === null || v.kind === "unsure") && plainCourse(v.name));
  const sort = shortCourse(`${v.name} ${v.english_name ?? ""}`) ? "short golf course" : "golf course";
  const what = KIND[v.kind ?? ""] ?? (!course ? null : v.holes_total ? `${/^(8|11|18)/.test(String(v.holes_total)) ? "an" : "a"} ${v.holes_total}-hole ${sort}` : `a ${sort}`);
  const town = v.locality && !v.name.toLowerCase().includes(v.locality.toLowerCase()) ? v.locality : null;
  const where = [town, v.region !== v.locality ? v.region : null, countryName(v.country_code)].filter(Boolean).join(", ");
  if (what || where) out.push(`${v.name} is${what ? ` ${what}` : ""}${where ? ` in ${where}` : ""}.`);
  const made = [v.opened_year && `opened in ${v.opened_year}`, v.designer && `was designed by ${v.designer}`].filter(Boolean) as string[];
  if (made.length && course) out.push(`It ${list(made)}${v.par ? `, and the par is ${v.par}` : ""}.`); else if (v.par && course) out.push(`The par is ${v.par}.`);
  if (played.length) {
    const by = new Map<string, number[]>();
    for (const t of played) by.set(t.series ?? t.name.replace(/^\d{4}\s+|\s+\d{4}$/g, ""), [...(by.get(t.series ?? t.name.replace(/^\d{4}\s+|\s+\d{4}$/g, "")) ?? []), t.year]);
    const top = [...by].sort((a, b) => b[1].length - a[1].length || Math.max(...b[1]) - Math.max(...a[1])).slice(0, 3);
    const each = top.map(([n, years]) => `the ${n.replace(/^the\s+/i, "")} (${years.length > 1 ? `${years.length === 2 ? "twice" : `${years.length} times`}, last in ${Math.max(...years)}` : years[0]})`);
    out.push(by.size > 3 ? `Tournaments held here include ${list(each)}.` : `It has hosted ${list(each)}.`);
  }
  if (place) {
    const seen = place.setting?.in_words.toLowerCase().replace(/^by the sea, (.+)$/, "$1 and by the sea").replace("built up around", "surrounded by buildings"), ground = place.relief_m === null || place.relief_m === undefined ? null : lie(place.relief_m), up = place.altitude_m;
    const bits = [ground && `The ground is ${ground}`, seen && `${ground ? "it's" : "It's"} ${seen}`].filter(Boolean) as string[];
    if (bits.length) out.push(`${list(bits)}${up && up >= 100 ? `, ${up} metres above sea level` : ""}.`);
    const y = place.climate, best = y?.best_in_words;
    if (y && best) {
      const hot = y.months.reduce((a, b) => (b.high_c > a.high_c ? b : a)), cold = y.months.reduce((a, b) => (b.high_c < a.high_c ? b : a));
      out.push(y.best_months.length === 12 ? `The weather suits golf all year, with usual highs from ${Math.round(cold.high_c)}°C in ${MONTHS[cold.month - 1]} to ${Math.round(hot.high_c)}°C in ${MONTHS[hot.month - 1]}.`
        : `The best weather for golf is usually ${best}, and the usual high in ${MONTHS[hot.month - 1]} is ${Math.round(hot.high_c)}°C.`);
    }
    const s = place.nearby?.station, a = place.nearby?.airports[0];
    if (s || a) out.push(`${[s && `${s.name.replace(/\s+(railway |train )?station(,.*| \(.*\))?$/i, "")} station is ${about(s.km)} km away`, a && `${a.name} is ${s ? "" : "the nearest airport, "}${about(a.km)} km${s ? "" : " away"}`].filter(Boolean).join(", and ")}, in a straight line.`);
  }
  return out;
}

export async function aboutVenue(db: SqlDb, id: string, live: string) {
  const v = await db.first<Known & { id: string; latitude: number | null; longitude: number | null; courses: number }>(
    `SELECT v.id, v.name, v.english_name, v.country_code, v.region, v.locality, v.holes_total, v.designer, v.opened_year, v.latitude, v.longitude, (SELECT kind FROM venue_sorts t WHERE t.venue_id = v.id AND t.accepted_at IS NOT NULL) AS kind,
       (SELECT COUNT(*) FROM courses c WHERE c.venue_id = v.id AND c.status = 'published') AS courses, (SELECT MAX(par_total) FROM courses c WHERE c.venue_id = v.id AND c.status = 'published') AS par
     FROM venues v WHERE v.id = ? AND v.status = 'published' ${live}`, [id]);
  if (!v || !v.name) return null;
  const own = v.name;
  // The sentences are in English, so a club with an English name goes by it.
  if (v.english_name) v.name = v.english_name;
  const [place, played] = await Promise.all([v.latitude === null || v.longitude === null ? null : placeOf(db, id, live), tournamentsAt(db, v)]);
  // Two courses have two pars, and we'd be guessing which one people mean.
  const sentences = describe({ ...v, par: v.courses === 1 ? v.par : null }, place, played);
  return { venue_id: v.id, name: own, text: sentences.join(" "), sentences, place, credits: [...(place?.attribution ?? []), ...(played.length ? [{ name: SOURCE.name, licence: SOURCE.licence, attribution: null, terms_url: SOURCE.url }] : [])] };
}
