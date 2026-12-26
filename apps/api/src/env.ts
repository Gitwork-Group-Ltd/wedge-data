import type { Role, TokenScope } from "@hub/schema";

export interface Env {
  CORE_DB: D1Database;
  OSM_DB: D1Database;
  /** A paid provider's data. Absent once every provider has been phased out. */
  LICENSED_DB?: D1Database;
  /** Wedge's own notes. Never part of the Data API. */
  BRAIN_DB?: D1Database;
  FILES?: R2Bucket;
  /** Cloudflare Workers AI. Without it, reading and sorting wait for an outside agent or a person. */
  AI?: Ai;
  /** Most neurons to use a day. Default 9000, under the free 10,000. */
  AI_DAILY_NEURONS?: string;
  /** Most new venues Autopilot publishes a day. Default 1800, which suits the free plan. */
  VENUES_A_DAY?: string;
  ENVIRONMENT: string;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  ACCESS_JWKS_OVERRIDE?: string;
  BOOTSTRAP_ADMIN_EMAIL?: string;
  OSM_API_ENABLED?: string;
  /** Least time between two requests to one site, in ms. Default 5000. */
  SITE_GAP_MS?: string;
  /** Signs messages to other platforms. A Worker secret, at least 32 characters. */
  WEBHOOK_KEY?: string;
  /** This hub's own address, for links in messages sent by the timer. */
  PUBLIC_ORIGIN?: string;
  HOOK_GRACE_MS?: string;
  /** Stops one key using up the day's free reads for everyone. */
  KEY_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  /** Slows down anyone registering assistants over and over. */
  REGISTER_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

export type Actor =
  | { kind: "user"; email: string; role: Role }
  | { kind: "token"; id: string; scope: TokenScope; name: string; sourceId: string | null; integrationId: string | null; notes: boolean; shelf: string | null };

export function actorId(a: Actor): string {
  return a.kind === "user" ? a.email : `token:${a.id}`;
}

export type AppBindings = { Bindings: Env; Variables: { actor: Actor } };

export function isProduction(env: Env): boolean {
  return env.ENVIRONMENT === "production";
}

/** SQL that keeps fictional rows out of a production answer. */
export const fixtureFilter = (env: Env, alias: string) => (isProduction(env) ? `AND ${alias}.is_fixture = 0` : "");

/** Marks a lookup the hub makes for someone already signed in, so it can use the Data API's own routes. Nothing from outside can carry a symbol. */
const INSIDE = Symbol("inside");
export const inside = (env: Env): Env => ({ ...env, ...{ [INSIDE]: true } });
export const isInside = (env: Env) => INSIDE in env;
