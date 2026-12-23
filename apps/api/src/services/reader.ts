/**
 * The hub's own reader: works through the reading list on a timer, using Workers AI to say what a
 * scorecard's columns mean. Code copies the numbers, every value is checked against the page, and it all
 * ends in Review. It uses the same functions as an outside agent, so it can do no more than one.
 */
import { findTables, readPage, usefulLinks } from "../../../../agent/read.mjs";
import type { Env } from "../env.js";
import type { SqlDb } from "../lib/db.js";
import { HttpError } from "../lib/errors.js";
import { followLink, nextItem, skipItem, submitFindings } from "./agent.js";
import { aiReady, askAi } from "./ai.js";
import { matchRequests, sortRequests } from "./requests.js";
import { organise } from "./organise.js";
import { queueClubSites } from "./sites.js";

const ME = "hub-reader";

/** Reads one page. Returns false when there was nothing to read. */
export async function readOne(env: Env, db: SqlDb): Promise<boolean> {
  const item = await nextItem(env, db, ME);
  if (!item) return false;
  const known = !!item.about?.venue;
  let links = 0;
  for (const l of usefulLinks(item.links)) {
    try { if ((await followLink(db, item.id, ME, l.url)).queued) links++; } catch (e) { if (!(e instanceof HttpError)) throw e; }
  }
  // We already know where a listed club is. Only a scorecard is worth the model's time.
  if (known && !findTables(item.text).length) {
    await skipItem(db, item.id, ME, links ? `No scorecard on this page. ${links} linked ${links === 1 ? "page" : "pages"} to read next.` : "No scorecard here or linked from here");
    return true;
  }
  const values = await readPage(item, (prompt, schema) => askAi(env, db, prompt, schema as Record<string, unknown>));
  // The venue's own details came from the list. A website's wording of them isn't news.
  const useful = known ? values.filter((v) => v.type !== "venue") : values;
  // A course name alone isn't worth anyone's time to review.
  if (useful.some((v) => v.type !== "course" || v.field !== "name")) await submitFindings(db, ME, item.id, useful);
  else await skipItem(db, item.id, ME, "No golf data found");
  return true;
}

/** Called by its own timer. One job a run, to stay inside the free plan's limits. */
export async function readerTurn(env: Env, db: SqlDb): Promise<void> {
  if (!(await aiReady(env, db))) return void (await matchRequests(env, db));
  if (await readOne(env, db)) return;
  if (await queueClubSites(db)) return;
  if (await matchRequests(env, db)) return;
  if (await sortRequests(env, db)) return;
  await organise(env, db);
}
