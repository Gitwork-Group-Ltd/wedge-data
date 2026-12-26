/** Opening hours from OpenStreetMap for the course maps we already hold. For the OSM database only. node osm-hours.mjs <type>=<tags.jsonl>... > out.sql */
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
const q = (s) => `'${s.replaceAll("'", "''")}'`;
for (const arg of process.argv.slice(2)) {
  const [type, file] = arg.split("=");
  for await (const line of createInterface({ input: createReadStream(file) })) {
    if (!line.includes('"opening_hours"')) continue;
    const { id, tags } = JSON.parse(line), hours = tags.opening_hours?.trim();
    // Only the course itself. A clubhouse's hours are often the bar's.
    if (tags.leisure !== "golf_course" || (tags.golf && tags.golf !== "course") || !hours || hours.length > 200 || !/\d|sunrise|dawn/.test(hours) || /[<>{}\\\n]/.test(hours)) continue;
    console.log(`UPDATE osm_courses SET opening_hours = ${q(hours)} WHERE id = '${type}/${Number(id)}' AND opening_hours IS NULL;`);
  }
}
