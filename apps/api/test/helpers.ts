/**
 * Test harness: a real D1 (Miniflare) with the real migrations, and a local signing key
 * standing in for Cloudflare Access. All golf data here is fictional.
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { Miniflare } from "miniflare";
import type { TokenScope } from "@hub/schema";
import { createApp } from "../src/app.js";
import type { Env } from "../src/env.js";
import { D1Adapter } from "../src/lib/db.js";
import { TokensRepo } from "../src/repo/tokens.js";
import { UsersRepo } from "../src/repo/users.js";

export const TEAM = "test-team.cloudflareaccess.com";
export const AUD = "test-aud";
export const ADMIN = "admin@example.test";
export const REVIEWER = "reviewer@example.test";
export const VIEWER = "viewer@example.test";

/** Splits a migration into statements, keeping CREATE TRIGGER ... END; whole. */
export function splitSql(sql: string): string[] {
  const out: string[] = [];
  let buf = "";
  for (const line of sql.split("\n")) {
    const stripped = line.replace(/--.*$/, "").trimEnd();
    if (!stripped.trim()) continue;
    buf += stripped + "\n";
    const inTrigger = /CREATE TRIGGER/i.test(buf);
    if (inTrigger ? /^END;$/m.test(stripped) : stripped.trim().endsWith(";")) {
      out.push(buf.trim().replace(/;$/, ""));
      buf = "";
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

export async function migrate(db: D1Database, which: "core" | "osm" | "licensed" | "brain") {
  const dir = fileURLToPath(new URL(`../migrations/${which}/`, import.meta.url).href);
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await db.batch(splitSql(readFileSync(dir + f, "utf8")).map((s) => db.prepare(s)));
}

export interface Harness {
  env: Env;
  mf: Miniflare;
  db: D1Adapter;
  fetch: (path: string, init?: RequestInit & { as?: string; token?: string }) => Promise<Response>;
  json: <T = any>(path: string, init?: RequestInit & { as?: string; token?: string }) => Promise<{ status: number; body: T; res: Response }>;
  jwt: (email: string, opts?: { aud?: string; iss?: string; key?: CryptoKey; expired?: boolean }) => Promise<string>;
  tokens: Record<TokenScope, string>;
  stop: () => Promise<void>;
}

export async function harness(overrides: Partial<Env> = {}): Promise<Harness> {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok') } }",
    compatibilityDate: "2026-07-01",
    d1Databases: { CORE_DB: "core", OSM_DB: "osm", LICENSED_DB: "licensed", BRAIN_DB: "brain" },
  });
  const CORE_DB = (await mf.getD1Database("CORE_DB")) as unknown as D1Database;
  const OSM_DB = (await mf.getD1Database("OSM_DB")) as unknown as D1Database;
  await migrate(CORE_DB, "core");
  await migrate(OSM_DB, "osm");
  const LICENSED_DB = (await mf.getD1Database("LICENSED_DB")) as unknown as D1Database;
  await migrate(LICENSED_DB, "licensed");
  const BRAIN_DB = (await mf.getD1Database("BRAIN_DB")) as unknown as D1Database;
  await migrate(BRAIN_DB, "brain");

  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const env: Env = {
    CORE_DB, OSM_DB, LICENSED_DB, BRAIN_DB, ENVIRONMENT: "test", ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD,
    ACCESS_JWKS_OVERRIDE: JSON.stringify({ keys: [jwk] }), OSM_API_ENABLED: "false", SITE_GAP_MS: "0", HOOK_GRACE_MS: "0", WEBHOOK_KEY: "test-only-signing-secret-0123456789abcdef", PUBLIC_ORIGIN: "https://hub.example.test", ...overrides,
  };
  const db = new D1Adapter(CORE_DB);
  const users = new UsersRepo(db);
  await users.upsert(ADMIN, "admin", true);
  await users.upsert(REVIEWER, "reviewer", true);
  await users.upsert(VIEWER, "viewer", true);
  const repo = new TokensRepo(db);
  const tokens = {} as Record<TokenScope, string>;
  for (const scope of ["pipeline", "agent", "read_api", "osm_loader", "intake"] as const) tokens[scope] = (await repo.create(`test ${scope}`, scope, ADMIN, null)).token;

  const jwt: Harness["jwt"] = (email, opts = {}) => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ email })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuedAt(now - 60)
      .setIssuer(opts.iss ?? `https://${TEAM}`)
      .setAudience(opts.aud ?? AUD)
      .setExpirationTime(opts.expired ? now - 30 : now + 3600)
      .sign(opts.key ?? privateKey);
  };

  const app = createApp();
  const doFetch: Harness["fetch"] = async (path, init = {}) => {
    const headers = new Headers(init.headers);
    if (init.as) headers.set("cf-access-jwt-assertion", await jwt(init.as));
    if (init.token) headers.set("authorization", `Bearer ${init.token}`);
    return app.request(path, { ...init, headers }, env);
  };
  return {
    env, mf, db, fetch: doFetch, jwt, tokens,
    json: async (path, init) => {
      const res = await doFetch(path, init);
      const text = await res.clone().text();
      return { status: res.status, body: text ? JSON.parse(text) : null, res };
    },
    stop: () => mf.dispose(),
  };
}

export const post = (body: unknown) => ({ method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
export const put = (body: unknown) => ({ ...post(body), method: "PUT" });

export const fixtureSource = {
  name: "Fictional Links scorecard (test fixture)", kind: "fixture", licence: "Fictional test data", terms_url: "https://example.test/terms",
  date_checked: "2026-12-23", attribution: "Fictional data, not a real course", can_store: true, can_redistribute: true, can_use_with_ai: true, share_alike: false, max_cache_days: null,
};

/** A 9-hole fictional card. Pars add up to 36; lengths to 3160 yards. */
export const CARD = {
  pars: [4, 3, 5, 4, 4, 3, 4, 5, 4],
  si: [3, 9, 1, 5, 7, 8, 4, 2, 6],
  yards: [380, 160, 500, 360, 400, 150, 340, 480, 390],
};

export function courseClaims(recordId: string, over: { name?: string; slope?: number; si?: number[] } = {}) {
  const base = { source_record_id: recordId, observed_at: "2026-12-20T00:00:00Z" };
  const tee = "white-men";
  const claims: any[] = [
    { ...base, target: { type: "course" }, field: "name", value: over.name ?? "Fictional Links" },
    { ...base, target: { type: "course" }, field: "holes_count", value: 9 },
    { ...base, target: { type: "course" }, field: "par_total", value: 36 },
    { ...base, target: { type: "tee_set", tee_key: tee }, field: "name", value: "White" },
    { ...base, target: { type: "tee_set", tee_key: tee }, field: "par_total", value: 36 },
    { ...base, target: { type: "tee_set", tee_key: tee }, field: "length_total", value: 3160, unit: "yards" },
    { ...base, target: { type: "tee_set", tee_key: tee }, field: "slope_rating", value: over.slope ?? 120 },
  ];
  const si = over.si ?? CARD.si;
  CARD.pars.forEach((par, i) => {
    const hole = i + 1;
    claims.push({ ...base, target: { type: "hole", hole }, field: "par", value: par });
    claims.push({ ...base, target: { type: "hole_tee", hole, tee_key: tee }, field: "stroke_index", value: si[i] });
    claims.push({ ...base, target: { type: "hole_tee", hole, tee_key: tee }, field: "length", value: CARD.yards[i], unit: "yards" });
  });
  return claims;
}

/** Source approved, record stored, fictional venue published. Returns ids. */
export async function seedVenue(h: Harness) {
  const src = await h.json("/admin/api/sources", { ...post(fixtureSource), as: ADMIN });
  if (src.status !== 201) throw new Error(JSON.stringify(src.body));
  await h.json(`/admin/api/sources/${src.body.id}/review`, { ...post({ status: "approved" }), as: ADMIN });
  const rec = await h.json("/pipeline/source-records", {
    ...post({ source_id: src.body.id, url: "https://example.test/card", title: "Fictional card", fetched_at: "2026-12-20T00:00:00Z", idempotency_key: "rec-1" }),
    token: h.tokens.pipeline,
  });
  const venue = await h.json("/pipeline/proposals", {
    ...post({
      idempotency_key: "venue-1", title: "Fictional Links Golf Club", root_type: "venue",
      claims: [
        { target: { type: "venue" }, field: "name", value: "Fictional Links Golf Club", source_record_id: rec.body.id, observed_at: "2026-12-20T00:00:00Z" },
        { target: { type: "venue" }, field: "country_code", value: "GB", source_record_id: rec.body.id, observed_at: "2026-12-20T00:00:00Z" },
      ],
    }),
    token: h.tokens.pipeline,
  });
  const pub = await h.json(`/admin/api/proposals/${venue.body.id}/publish`, { ...post({ approve_all: true }), as: REVIEWER });
  if (pub.status !== 201) throw new Error(JSON.stringify(pub.body));
  return { sourceId: src.body.id as string, recordId: rec.body.id as string, venueId: venue.body.root_id as string };
}

export function submitCourse(h: Harness, ids: { recordId: string; venueId: string }, key: string, claims: unknown[], rootId?: string) {
  return h.json("/pipeline/proposals", {
    ...post({ idempotency_key: key, title: `Fictional Links ${key}`, root_type: "course", venue_id: ids.venueId, root_id: rootId, claims }),
    token: h.tokens.pipeline,
  });
}
