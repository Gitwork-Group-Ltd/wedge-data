/**
 * The hub's own reader: works through the reading list on a timer, using Workers AI to say what a
 * scorecard's columns mean. Code copies the numbers, every value is checked against the page, and it all
 * ends in Review. It uses the same functions as an outside agent, so it can do no more than one.
 */
import { findTables, plainFacts, readDetails, readPage, usefulLinks } from "../../../../agent/read.mjs";
import type { Env } from "../env.js";
import type { SqlDb } from "../lib/db.js";
import { problem } from "../lib/problems.js";
import { HttpError } from "../lib/errors.js";
import { FACT_LINES, followLink, nextItem, skipItem, submitFindings } from "./agent.js";
import { autopilot, publishIfSafe } from "./autopilot.js";
import { adviseNext } from "./triage.js";
import { aiReady, askAi } from "./ai.js";
import { matchRequests, sortRequests } from "./requests.js";
import { organise } from "./organise.js";
import { queueClubSites } from "./sites.js";

type Found = Awaited<ReturnType<typeof readDetails>>[number];
const ME = "hub-reader";
const GAPS = ["opening_hours", "phone", "designer", "opened_year", "holes_total", "booking_url"];

/** The facts a website could add to this item's venue: ones it doesn't have, and that aren't already waiting in Review. */
async function missing(db: SqlDb, item: string): Promise<string[]> {
  const v = await db.first<Record<string, unknown>>(`SELECT ${GAPS.join(", ")}, (SELECT json_group_array(c.field) FROM claims c WHERE c.entity_type = 'venue' AND c.entity_id = v.id AND c.status = 'pending') AS waiting FROM venues v WHERE id = (SELECT venue_id FROM work_items WHERE id = ?)`, [item]);
  const waiting = v ? (JSON.parse(v.waiting as string) as string[]) : [];
  return v ? GAPS.filter((f) => v[f] === null && !waiting.includes(f)) : [];
}

/** Reads one page. Says what it did, or null when there was nothing to read. */
export async function readOne(env: Env, db: SqlDb): Promise<string | null> {
  const item = await nextItem(env, db, ME);
  if (!item) return null;
  const known = !!item.about?.venue;
  let links = 0;
  for (const l of usefulLinks(item.links)) {
    try { if ((await followLink(db, item.id, ME, l.url)).queued) links++; } catch (e) { if (!(e instanceof HttpError)) throw e; }
  }
  const ask = (prompt: string, schema: unknown) => askAi(env, db, prompt, schema as Record<string, unknown>);
  // We already know where a listed club is. What's worth the model's time is a scorecard, and whatever we're still missing.
  const want = known ? await missing(db, item.id) : [];
  // What the hub can find without a model: links and data the site marks up for search engines, always the last few lines, then plain sentences.
  const useful: Found[] = [];
  for (const line of item.text.split("\n").slice(-3)) for (const [field, start] of Object.entries(FACT_LINES)) if (want.includes(field) && line.startsWith(start)) useful.push({ type: "venue", field, value: line.slice(start.length), quote: line });
  const left = () => want.filter((f) => f !== "booking_url" && !useful.some((u) => u.field === f));
  if (known) useful.push(...plainFacts(item.text, left()));
  if (known) useful.push(...(await readDetails(item, ask, left())));
  if (!known || findTables(item.text).length) useful.push(...(await readPage(item, ask)).filter((v) => !known || v.type !== "venue"));
  // A course name alone isn't worth anyone's time to review.
  if (useful.some((v) => v.type !== "course" || v.field !== "name")) {
    const { proposals } = await submitFindings(db, ME, item.id, useful);
    if ((await autopilot(db)).on) for (const p of proposals) await publishIfSafe(env, db, p);
  } else await skipItem(db, item.id, ME, `Nothing new on this page.${links ? ` ${links} linked ${links === 1 ? "page" : "pages"} to read next.` : ""}`);
  return `Read ${item.about?.venue ? `the website of ${item.title ?? "a club"}` : item.title ?? "a page"}`;
}

/**
 * Called by its own timer. One page or one round of sorting a run, to stay inside the free plan's limits.
 * There are thousands of pages to read, so every third run sorts first or the sorting would never get a turn.
 */
export async function readerTurn(env: Env, db: SqlDb, sortFirst = false): Promise<string | null> {
  const asked = async () => { const n = await matchRequests(env, db); return n ? `Checked ${n} course ${n === 1 ? "request" : "requests"}` : null; };
  if (!(await aiReady(env, db))) return asked();
  if (await adviseNext(env, db)) return "Checked something waiting in Review";
  const read = async (): Promise<string | null> => { const said = await readOne(env, db); if (said) return said; const n = await queueClubSites(db); return n ? `Added ${n} club websites to the reading list` : null; };
  const sort = async () => {
    const checked = await asked();
    if (checked) return checked;
    // Side by side, so a long list of requests doesn't hold up the sorting, or the other way round.
    let did = 0;
    try { did = await sortRequests(env, db); } catch (e) { problem("reader", "Course requests weren't matched", e); }
    return [did ? `Matched ${did} course ${did === 1 ? "request" : "requests"}` : null, await organise(env, db)].filter(Boolean).join(". ") || null;
  };
  for (const job of sortFirst ? [sort, read] : [read, sort]) { const said = await job(); if (said) return said; }
  return null;
}
