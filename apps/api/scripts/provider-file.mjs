/**
 * Turns a paid provider's club list and cards (already downloaded, kept out of Git) into SQL for hub_licensed.
 * Clubs we already hold are tied to our Wedge ID. The rest get a Wedge ID of their own straight away,
 * so our data can be mapped onto them later and the provider dropped without any id changing.
 *
 * node provider-file.mjs <dir with clubs/ ukie/ cards/> <venues.json from hub_core> <out dir> [GB,IE,...]
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { matchPlaces, nameScore, normaliseName } from "@hub/matching";
import { countryCode, grid, writeSql } from "./geo.mjs";

const PROVIDER = "golfapi";
const clean = (v) => { const s = String(v ?? "").replace(/\s+/g, " ").trim(); return s || null; };
const int = (v, lo, hi) => { const n = Number(v); return v !== "" && v !== null && Number.isInteger(n) && n >= lo && n <= hi ? n : null; };
const real = (v, lo, hi) => { const n = Number(v); return v !== "" && v !== null && Number.isFinite(n) && n >= lo && n <= hi ? n : null; };

/** The same club always gets the same id, however often this runs. Shaped as a version 8 UUID. */
export function wedgeId(clubId) {
  const h = createHash("sha256").update(`wedge:${PROVIDER}:${clubId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** What looks wrong on a card. Reported, never corrected. */
export function cardProblems(card, holes) {
  const out = [];
  const par = card.par.men.slice(0, holes), si = card.si.men.slice(0, holes);
  const missing = par.filter((p) => p === null).length;
  if (missing) out.push(`${missing} ${missing === 1 ? "hole has" : "holes have"} no par`);
  const have = si.filter((x) => x !== null);
  if (!have.length) out.push("No stroke index");
  else if (have.length < holes) out.push("Stroke index is incomplete");
  else if (new Set(have).size !== holes) out.push("Stroke index repeats a number");
  if (!card.tees.length) out.push("No tees");
  const odd = new Set();
  for (const t of card.tees) t.lengths.slice(0, holes).forEach((l, i) => {
    const yd = l === null ? null : card.unit === "metres" ? l * 1.0936 : l;
    if (yd !== null && par[i] !== null && ((par[i] === 3 && yd > 300) || (par[i] >= 5 && yd < 330) || (par[i] === 4 && (yd < 150 || yd > 560)))) odd.add(i + 1);
  });
  // A few forward tees are short on purpose, so only a pattern is worth a person's time.
  if (odd.size > 2) out.push(`Length and par look out of step on holes ${[...odd].sort((a, b) => a - b).join(", ")}`);
  return out;
}

export function toCard(d) {
  const holes = int(d.numHoles, 1, 36) ?? 18;
  const list = (a, lo, hi) => Array.from({ length: Math.max(holes, Math.min((a ?? []).length, 18)) }, (_, i) => int(a?.[i] ?? null, lo, hi));
  return {
    unit: d.measure === "m" ? "metres" : "yards",
    par: { men: list(d.parsMen, 2, 7), women: list(d.parsWomen, 2, 7) },
    si: { men: list(d.indexesMen, 1, 36), women: list(d.indexesWomen, 1, 36) },
    tees: (d.tees ?? []).map((t) => ({
      name: clean(t.teeName), colour: /^#[0-9a-f]{6}$/i.test(t.teeColor ?? "") ? t.teeColor : null,
      lengths: Array.from({ length: Math.max(holes, 18) }, (_, i) => int(t[`length${i + 1}`] ?? null, 20, 1200)).slice(0, Math.max(holes, (d.parsMen ?? []).length)),
      rating: { men: real(t.courseRatingMen, 20, 90), women: real(t.courseRatingWomen, 20, 90) },
      slope: { men: int(t.slopeMen, 55, 155), women: int(t.slopeWomen, 55, 155) },
    })).filter((t) => t.lengths.some((l) => l !== null)),
  };
}

export async function build(dir, venues, only) {
  const clubs = new Map();
  for (const sub of ["clubs", "ukie"]) if (existsSync(join(dir, sub))) for (const f of readdirSync(join(dir, sub)).filter((x) => x.endsWith(".json"))) for (const c of JSON.parse(readFileSync(join(dir, sub, f), "utf8")).clubs) clubs.set(String(c.clubID), c);
  const cards = new Map(), place = new Map();
  for (const f of existsSync(join(dir, "cards")) ? readdirSync(join(dir, "cards")).filter((x) => x.endsWith(".jsonl")) : []) {
    for await (const line of createInterface({ input: createReadStream(join(dir, "cards", f)) })) {
      let r; try { r = JSON.parse(line); } catch { continue; }
      cards.set(String(r.id), r);
      place.set(String(r.club), r.d);
    }
  }
  const near = grid(venues);
  const now = new Date().toISOString();
  const rows = [], courses = [];
  const stats = { clubs: 0, linked: 0, maybe: 0, unknown_country: 0, courses: 0, cards: 0, greens: 0, with_problems: 0 };
  const taken = new Map();
  for (const [id, c] of clubs) {
    const cc = countryCode(c.country2, c.country);
    if (only && !only.has(cc)) continue;
    const d = place.get(id) ?? {};
    const lat = real(d.latitude ?? "", -90, 90), lon = real(d.longitude ?? "", -180, 180);
    const here = lat && lon ? { lat, lon } : null;
    const name = clean(c.clubName) ?? "Unnamed club";
    let best = null, maybe = null;
    if (here) for (const v of near(lat, lon)) {
      const m = matchPlaces({ name, ...here }, v);
      const sameSite = host(d.website) && host(d.website) === host(v.website);
      const verdict = m.verdict === "maybe" && sameSite && nameScore(name, v.name) >= 0.4 ? "same" : m.verdict;
      if (verdict === "same" && (!best || m.score > best.score)) best = { ...m, v };
      else if (verdict === "maybe" && (!maybe || m.score > maybe.score)) maybe = { ...m, v };
    }
    const row = {
      id: `${PROVIDER}:${id}`, wedge_id: wedgeId(id), linked: 0, maybe_id: best ? null : (maybe?.v.id ?? null), name, norm: normaliseName(name), country_code: cc,
      region: clean(c.state), locality: clean(c.city), latitude: here?.lat ?? null, longitude: here?.lon ?? null,
      detail_json: JSON.stringify({ address: clean(d.address ?? c.address), postcode: clean(d.postalCode), website: /^https?:\/\/\S+$/i.test(clean(d.website) ?? "") ? clean(d.website) : null, phone: clean(d.telephone) }), updated_at: now,
    };
    if (best) {
      // Two of theirs claiming one of ours: the better match keeps it, the other goes to a person.
      const was = taken.get(best.v.id);
      if (!was || best.score > was.score) {
        if (was) Object.assign(was.row, { wedge_id: was.own, linked: 0, maybe_id: best.v.id });
        taken.set(best.v.id, { score: best.score, row, own: row.wedge_id });
        Object.assign(row, { wedge_id: best.v.id, linked: 1 });
      } else row.maybe_id = best.v.id;
    }
    rows.push(row);
    if (!cc) stats.unknown_country++;
    for (const k of c.courses ?? []) {
      const r = cards.get(String(k.courseID));
      const holes = int(r?.d.numHoles ?? k.numHoles, 1, 36);
      const card = r ? toCard(r.d) : null;
      const pts = (r?.p ?? []).flatMap((p) => (int(p.hole, 1, 36) && Math.abs(p.latitude) > 0.01 ? [[Number(p.hole), p.poi, p.location, p.sideFW, p.latitude, p.longitude]] : []));
      const usable = !!card && card.tees.length > 0 && card.par.men.some((p) => p !== null);
      const problems = usable ? cardProblems(card, holes ?? 18) : [];
      const pars = card?.par.men.slice(0, holes ?? 18) ?? [];
      courses.push({
        id: `${PROVIDER}:${k.courseID}`, club_id: row.id, name: clean(r?.d.courseName ?? k.courseName), holes_count: holes,
        par_total: pars.length && pars.every((p) => p !== null) ? pars.reduce((a, b) => a + b, 0) : null,
        has_card: usable ? 1 : 0, greens: new Set(pts.filter((p) => p[1] === 1).map((p) => p[0])).size,
        card_json: JSON.stringify(card ?? {}), points_json: pts.length ? JSON.stringify(pts) : null, problems: problems.join(". ") || null, updated_at: now,
      });
    }
  }
  stats.clubs = rows.length; stats.linked = rows.filter((r) => r.linked).length; stats.maybe = rows.filter((r) => r.maybe_id).length;
  stats.courses = courses.length; stats.cards = courses.filter((c) => c.has_card).length; stats.greens = courses.filter((c) => c.greens > 0).length; stats.with_problems = courses.filter((c) => c.problems).length;
  return { rows, courses, stats };
}
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return null; } };

export const CLUB_COLS = ["id", "wedge_id", "linked", "maybe_id", "name", "norm", "country_code", "region", "locality", "latitude", "longitude", "detail_json", "updated_at"];
export const COURSE_COLS = ["id", "club_id", "name", "holes_count", "par_total", "has_card", "greens", "card_json", "points_json", "problems", "updated_at"];
/** Makes clubs just loaded findable. */
export const SEARCH_SQL = `INSERT INTO lic_search (club_id, words) SELECT k.id, k.norm || ' | ' || lower(COALESCE(k.locality, '')) || ' | ' || COALESCE((SELECT group_concat(lower(c.name), ' | ') FROM lic_courses c WHERE c.club_id = k.id), '') FROM lic_clubs k WHERE k.id NOT IN (SELECT club_id FROM lic_search);`;
/** Counts are worked out once here, so no page has to read every row. */
export const TOTALS_SQL = `DELETE FROM lic_totals;
${SEARCH_SQL}
INSERT INTO lic_totals SELECT 'clubs', COUNT(*) FROM lic_clubs UNION ALL SELECT 'linked', SUM(linked) FROM lic_clubs UNION ALL SELECT 'maybe', COUNT(maybe_id) FROM lic_clubs;
INSERT INTO lic_totals SELECT 'courses', COUNT(*) FROM lic_courses UNION ALL SELECT 'cards', SUM(has_card) FROM lic_courses UNION ALL SELECT 'greens', SUM(greens > 0) FROM lic_courses UNION ALL SELECT 'problems', COUNT(problems) FROM lic_courses;
INSERT INTO lic_totals SELECT 'country:' || country_code, COUNT(*) FROM lic_clubs WHERE linked = 0 AND country_code IS NOT NULL GROUP BY country_code;
`;

// The name is checked too, because a bundled script that borrows wedgeId would otherwise run this.
if (process.argv[1]?.endsWith("provider-file.mjs") && import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [dir, venuesFile, out, countries] = process.argv.slice(2);
  const { rows, courses, stats } = await build(dir, JSON.parse(readFileSync(venuesFile, "utf8")), countries ? new Set(countries.split(",")) : null);
  mkdirSync(out, { recursive: true });
  const a = writeSql(join(out, "1-clubs"), "lic_clubs", CLUB_COLS, rows), b = writeSql(join(out, "2-courses"), "lic_courses", COURSE_COLS, courses);
  writeFileSync(join(out, "9-totals.sql"), TOTALS_SQL);
  writeFileSync(join(out, "clubs.json"), JSON.stringify(rows.map((r) => ({ id: r.wedge_id, name: r.name, lat: r.latitude, lon: r.longitude }))), { mode: 0o600 });
  console.log(stats, "files", a.files.length + b.files.length + 1, "too big", [...a.skipped, ...b.skipped]);
}
