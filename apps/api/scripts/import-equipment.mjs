/**
 * Sends a sourced equipment CSV to the hub for review. Nothing is published.
 *
 *   node scripts/import-equipment.mjs file.csv                               dry run
 *   HUB_URL=... HUB_PIPELINE_TOKEN=... node scripts/import-equipment.mjs file.csv --send "Brand=source-id" ...
 *
 * Each brand needs its own approved source in the hub. The hub refuses any that isn't.
 */
import { readFileSync } from "node:fs";
import { parseCsv, toProposals } from "./equipment-csv.mjs";

const [file, ...rest] = process.argv.slice(2);
if (!file) { console.error("Give the CSV file to read"); process.exit(1); }
const { proposals, problems } = toProposals(parseCsv(readFileSync(file, "utf8")));
for (const p of proposals) console.log(`${p.title}: ${p.claims.length} values`);
for (const p of problems) console.log(`Check: ${p}`);
console.log(`${proposals.length} models, ${proposals.reduce((n, p) => n + p.claims.length, 0)} values`);
if (!rest.includes("--send")) { console.log("Dry run. Nothing was sent."); process.exit(0); }

const { HUB_URL, HUB_PIPELINE_TOKEN } = process.env;
if (!HUB_URL || !HUB_PIPELINE_TOKEN) { console.error("Set HUB_URL and HUB_PIPELINE_TOKEN"); process.exit(1); }
const sources = Object.fromEntries(rest.filter((a) => a.includes("=")).map((a) => [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)]));
const missing = [...new Set(proposals.map((p) => p.brand))].filter((b) => !sources[b]);
if (missing.length) { console.error(`No source id given for: ${missing.join(", ")}`); process.exit(1); }

async function post(path, body) {
  const res = await fetch(new URL(`/pipeline${path}`, HUB_URL), { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${HUB_PIPELINE_TOKEN}` }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${path} answered ${res.status}: ${json?.error?.message ?? "no message"}`);
  return json;
}
for (const p of proposals) {
  const key = `equipment-csv:${p.url}:${p.fetched_at}`;
  const record = await post("/source-records", { source_id: sources[p.brand], url: p.url, title: p.title, fetched_at: p.fetched_at, idempotency_key: key });
  const r = await post("/proposals", { idempotency_key: key, title: p.title, root_type: "equipment", claims: p.claims.map((c) => ({ ...c, source_record_id: record.id, observed_at: p.fetched_at })) });
  console.log(`${p.title}: ${r.created ? "sent for review" : "already sent"}`);
}
