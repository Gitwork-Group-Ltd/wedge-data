/**
 * Turns golf tournaments from Wikidata (CC0) into SQL for the tournaments table in hub_core.
 * node tournaments-file.mjs <answer.json from the Wikidata query service> <out dir> <data date>
 *
 * The answer is a list of { e, name, start, end?, loc, place, coord?, country?, winners?, isgolf? }, one per event and place.
 * Which venue an event belongs to isn't stored: it's worked out from the place when someone asks, so venues added later are matched too.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { writeSql } from "./geo.mjs";

export const COLS = ["id", "name", "series", "year", "starts_on", "ends_on", "winners", "place", "at_course", "country_code", "latitude", "longitude", "data_date"];
/** The same tournament under its other names. */
const SAME = [
  [/^(the )?(british )?open( championship)?$/i, "The Open Championship"], [/^(the )?masters( tournament)?$/i, "Masters Tournament"], [/^(u\.?s\.?|united states) open( championship| \(golf\))?$/i, "U.S. Open"],
  [/^(u\.?s\.?|united states) women'?s open.*$/i, "U.S. Women's Open"], [/^(kpmg )?(women'?s pga|lpga) championship$/i, "Women's PGA Championship"], [/^(the )?players championship$/i, "The Players Championship"],
  [/^(aig |ricoh |weetabix )?(women'?s british open|women'?s open)$/i, "Women's Open"], [/^(ana inspiration|kraft nabisco championship|nabisco (dinah shore|championship)|(colgate|nabisco) dinah shore|(the )?chevron championship)$/i, "Chevron Championship"],
];
const COURSE = /\b(golf|links|country club|g\.?c\.?|tpc|course|muirfield)\b/i;

export function series(name) {
  const s = name.replace(/\b(1[89]|20)\d\d\b([–-]\d\d(\d\d)?)?/g, "").replace(/\b\d+(st|nd|rd|th)\b/gi, "").replace(/\b(golf championship|(?<!of )golf)$/i, (m) => (/^golf$/i.test(m) ? "" : "Championship")).replace(/\s+/g, " ").replace(/^[\s,:–-]+|[\s,:–-]+$/g, "").trim();
  return SAME.find(([re]) => re.test(s))?.[1] ?? (s || null);
}

export function readEvents(answer, date) {
  const best = new Map();
  for (const r of answer) {
    const id = r.e?.split("/").pop(), name = String(r.name ?? "").trim(), winners = [...new Set(String(r.winners ?? "").split("|").map((w) => w.trim()).filter(Boolean))];
    if (!/^Q\d+$/.test(id ?? "") || !name || name.length > 150 || !r.place || r.place.length > 150) continue;
    // A games with golf as one of many sports: the place is a city, and the winners are of everything.
    if (winners.length > 3 || (/\b(games|olympics|sports festival)\b/i.test(name) && !/golf/i.test(name))) continue;
    const year = Number(/\b(1[89]|20)\d\d\b/.exec(name)?.[0] ?? r.start?.slice(0, 4));
    if (!(year >= 1850 && year <= 2100)) continue;
    // Wikidata writes "some time in 1977" as the first of January.
    const day = (d) => (/^\d{4}-\d\d-\d\d/.test(d ?? "") && d.slice(5, 10) !== "01-01" && Number(d.slice(0, 4)) === year ? d.slice(0, 10) : null);
    const at = /^Point\((-?[\d.]+) (-?[\d.]+)\)$/.exec(r.coord ?? "");
    const row = {
      id, name, series: series(name), year, starts_on: day(r.start), ends_on: day(r.end), winners: winners.join(", ") || null, place: r.place, at_course: r.isgolf || COURSE.test(r.place) ? 1 : 0,
      country_code: /^[A-Z]{2}$/.test(r.country ?? "") ? r.country : null, latitude: at ? Number(Number(at[2]).toFixed(5)) : null, longitude: at ? Number(Number(at[1]).toFixed(5)) : null, data_date: date,
    };
    const had = best.get(id);
    if (!had || row.at_course > had.at_course) best.set(id, row);
  }
  return [...best.values()].sort((a, b) => b.year - a.year || a.name.localeCompare(b.name));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [file, out, date] = process.argv.slice(2);
  const rows = readEvents(JSON.parse(readFileSync(file, "utf8")), date);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "events.json"), JSON.stringify(rows), { mode: 0o600 });
  console.log(rows.length, "events", writeSql(join(out, "1-events"), "tournaments", COLS, rows).files.length, "files");
}
