#!/usr/bin/env node
/**
 * Works through the hub's reading list with a model on Ollama. No packages to install.
 *
 *   HUB_AGENT_TOKEN=... node agent/run.mjs            until the list is empty
 *   HUB_AGENT_TOKEN=... node agent/run.mjs --watch    keep checking every minute
 *
 * HUB_URL       default http://localhost:8787
 * OLLAMA_URL    default http://localhost:11434
 * OLLAMA_MODEL  default qwen2.5:3b
 */
import { pathToFileURL } from "node:url";
import { readPage, usefulLinks } from "./read.mjs";

export function ollama(url, model) {
  return async (prompt, schema) => {
    const res = await fetch(`${url}/api/chat`, {
      method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(600_000),
      body: JSON.stringify({ model, stream: false, format: schema, options: { temperature: 0, num_ctx: 8192 }, messages: [{ role: "user", content: prompt }] }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Ollama: ${body.error ?? res.status}`);
    return JSON.parse(body.message.content);
  };
}

/** Reads pages until there are none left. `hub(tool, body)` calls the hub; `ask` calls the model. */
export async function work({ hub, ask, log = () => {}, max = 100 }) {
  let pages = 0;
  for (; pages < max; pages++) {
    const { item } = await hub("next_page", {});
    if (!item) break;
    log(`Reading ${item.url}`);
    let values;
    try {
      values = await readPage(item, ask);
    } catch (e) {
      // Leave the page with the hub: it hands it out again after 30 minutes, three times at most.
      log(`  Couldn't read it: ${e.message}`);
      throw e;
    }
    for (const link of usefulLinks(item.links)) {
      try { await hub("follow_link", { item_id: item.id, url: link.url }); log(`  Will also read ${link.url}`); } catch (e) { log(`  Skipped ${link.url}: ${e.message}`); }
    }
    if (!values.length) {
      await hub("skip_page", { item_id: item.id, reason: "No golf data found" });
      log("  Nothing found");
      continue;
    }
    const r = await hub("submit_values", { item_id: item.id, values });
    log(`  ${r.accepted} sent for review, ${r.refused.length} refused${r.refused.length ? ` (${[...new Set(r.refused.map((x) => `${x.field}: ${x.reason}`))].slice(0, 4).join("; ")})` : ""}`);
  }
  return pages;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { HUB_URL = "http://localhost:8787", HUB_AGENT_TOKEN, OLLAMA_URL = "http://localhost:11434", OLLAMA_MODEL = "qwen2.5:3b" } = process.env;
  if (!HUB_AGENT_TOKEN) {
    console.error("Set HUB_AGENT_TOKEN to an agent key. Create one on the hub's Integrations page.");
    process.exit(1);
  }
  const hub = async (tool, body) => {
    const res = await fetch(`${HUB_URL}/agent/${tool}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${HUB_AGENT_TOKEN}` }, body: JSON.stringify(body) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error?.message ?? `The hub answered ${res.status}`);
    return out;
  };
  const watch = process.argv.includes("--watch");
  do {
    try {
      const n = await work({ hub, ask: ollama(OLLAMA_URL, OLLAMA_MODEL), log: console.log });
      if (!watch) console.log(n ? `Done. ${n} ${n === 1 ? "page" : "pages"} read.` : "Nothing to read.");
    } catch (e) {
      console.error(e.message);
      if (!watch) process.exit(1);
    }
    if (watch) await new Promise((r) => setTimeout(r, 60_000));
  } while (watch);
}
