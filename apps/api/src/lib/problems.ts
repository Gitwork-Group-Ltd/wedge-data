/** Things that go wrong without stopping a job. They're kept once its run ends, and shown on the Jobs page. */
import { nowIso } from "./ids.js";

export type JobId = "autopilot" | "reader" | "collect" | "photos" | "hooks" | "coverage" | "pages";
export interface Problem { job: JobId; at: string; message: string }

/** Errors here come from code and databases, and never carry a key or a page's text. */
export const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").slice(0, 300) || "No reason given";

const list: Problem[] = [];
export function problem(job: JobId, what: string, e: unknown) {
  console.error(what, reason(e));
  if (list.length < 20) list.push({ job, at: nowIso(), message: `${what}: ${reason(e)}` });
}
export const takeProblems = () => list.splice(0);
