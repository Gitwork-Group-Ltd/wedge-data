/**
 * The hub's own language model, on Cloudflare Workers AI. It only ever sees text it's given and only ever
 * answers with data. Spending stops at a daily limit, set under the free allowance of 10,000 a day.
 */
import type { Env } from "../env.js";
import type { SqlDb } from "../lib/db.js";

/** An open-weight model with a large context. Changing it means changing the prices too. */
export const MODEL = "@cf/zai-org/glm-4.7-flash";
/** Neurons per token, from Cloudflare's price list, December 2026. */
const IN = 5_500 / 1e6, OUT = 36_400 / 1e6;
const MAX_OUT = 1_500;
const METRIC = "ai_neurons";
const today = () => new Date().toISOString().slice(0, 10);

export const aiLimit = (env: Env) => Math.max(0, Number(env.AI_DAILY_NEURONS ?? 9_000) || 0);

export async function aiUsed(db: SqlDb): Promise<number> {
  return (await db.first<{ amount: number }>("SELECT amount FROM usage_daily WHERE day = ? AND metric = ?", [today(), METRIC]))?.amount ?? 0;
}
export const aiReady = async (env: Env, db: SqlDb) => !!env.AI && (await aiUsed(db)) < aiLimit(env);

const spend = (db: SqlDb, n: number) => db.run("INSERT INTO usage_daily (day, metric, amount) VALUES (?, ?, ?) ON CONFLICT(day, metric) DO UPDATE SET amount = amount + excluded.amount", [today(), METRIC, Math.ceil(n)]);

/** The first complete JSON object in an answer. Models sometimes wrap it in words or a code fence. */
export function firstJson(s: string): unknown {
  for (let from = s.indexOf("{"), tries = 0; from >= 0 && tries < 5; from = s.indexOf("{", from + 1), tries++) {
    let depth = 0, quoted = false;
    for (let i = from; i < s.length; i++) {
      const c = s[i];
      if (quoted) { if (c === "\\") i++; else if (c === '"') quoted = false; } else if (c === '"') quoted = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) { try { return JSON.parse(s.slice(from, i + 1)); } catch { break; } }
    }
  }
  throw new Error("The model didn't answer with data");
}

/** Asks for an object in the given shape. The caller still has to check every value. */
export async function askAi(env: Env, db: SqlDb, prompt: string, schema: Record<string, unknown>): Promise<any> {
  if (!env.AI) throw new Error("No AI model is connected");
  if ((await aiUsed(db)) >= aiLimit(env)) throw new Error("Today's AI allowance is used up");
  const content = `${prompt}\n\nAnswer with JSON only, in this shape:\n${JSON.stringify(schema)}`;
  const r = (await env.AI.run(MODEL, {
    messages: [{ role: "user", content }], temperature: 0, max_completion_tokens: MAX_OUT, chat_template_kwargs: { enable_thinking: false },
    response_format: { type: "json_schema", json_schema: { name: "answer", schema } },
  })) as { choices?: { message?: { content?: string | null } }[]; response?: unknown; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  // When a call doesn't say what it used, assume about three letters a token and a full answer.
  await spend(db, (r.usage?.prompt_tokens ?? content.length / 3) * IN + (r.usage?.completion_tokens ?? MAX_OUT) * OUT);
  const out = r.choices?.[0]?.message?.content ?? r.response;
  return typeof out === "object" && out !== null ? out : firstJson(String(out ?? ""));
}
