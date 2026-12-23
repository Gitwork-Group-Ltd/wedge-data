/**
 * Turns a sourced equipment CSV into a file the hub's Upload button takes.
 *   node scripts/equipment-file.mjs makers.csv sources.json out.json
 * sources.json lists each brand's registry entry, with "brand" added.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parseCsv, toProposals } from "./equipment-csv.mjs";

const [csv, terms, dst] = process.argv.slice(2);
const { proposals, problems } = toProposals(parseCsv(readFileSync(csv, "utf8")));
const sources = JSON.parse(readFileSync(terms, "utf8"));
const equipment = proposals.map(({ brand, title, url, fetched_at, claims }) => {
  const s = sources.find((x) => x.brand === brand);
  if (!s) throw new Error(`No source entry for ${brand}`);
  return { source: s.name, title, url, fetched_at, claims };
});
writeFileSync(dst, JSON.stringify({ hub_file: 1, title: `Clubs from ${sources.map((s) => s.brand).join(", ")}`, sources: sources.map(({ brand: _, ...s }) => s), equipment }));
console.log(`${equipment.length} models, ${equipment.reduce((n, e) => n + e.claims.length, 0)} values.`, problems.length ? `Left out: ${problems.join("; ")}` : "");
