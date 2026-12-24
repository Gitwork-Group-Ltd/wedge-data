/** Assistants connecting by signing in. The rules here decide who can read Wedge's notes, so they're tested closely. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { okRedirect, sameRedirect } from "../src/services/signin.js";
import { ADMIN, harness, post, VIEWER, type Harness } from "./helpers.js";

const VERIFIER = "fictional-verifier-0123456789-0123456789-0123456789";
const b64url = (b: ArrayBuffer) => Buffer.from(b).toString("base64url");
const RETURN = "https://assistant.example.test/callback";
const form = (o: Record<string, string>) => ({ method: "POST", body: new URLSearchParams(o).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
const list = { ...post({ jsonrpc: "2.0", id: 1, method: "tools/list" }) };

describe("where a sign-in may return to", () => {
  it("allows web apps, this computer and private link types, and nothing that runs code", () => {
    for (const u of [RETURN, "http://127.0.0.1:4321/cb", "http://localhost/cb", "cursor://anysphere.cursor-mcp/oauth/callback", "com.example.app:/cb"]) expect(okRedirect(u), u).toBe(true);
    for (const u of ["http://assistant.example.test/cb", "javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "blob:https://x.test/1", "https://a:b@x.test/", "https://x.test/#a", "nonsense", "http://127.0.0.1.evil.test/"]) expect(okRedirect(u), u).toBe(false);
    expect(sameRedirect("http://127.0.0.1/cb", "http://127.0.0.1:9999/cb")).toBe(true);
    for (const [a, b] of [[RETURN, `${RETURN}/x`], [RETURN, `${RETURN}?a=1`], ["http://127.0.0.1/cb", "http://127.0.0.1/other"], ["http://localhost/cb", "http://127.0.0.1/cb"], [RETURN, "https://assistant.example.test:444/callback"]] as const) expect(sameRedirect(a, b), b).toBe(false);
  });
});

describe("signing in an assistant", () => {
  let h: Harness;
  let app: string;
  let ask: Record<string, string>;
  beforeEach(async () => {
    h = await harness();
    app = (await h.json("/oauth/register", post({ client_name: "Fictional\u202e Assistant", redirect_uris: [RETURN] }))).body.client_id;
    ask = { response_type: "code", client_id: app, redirect_uri: RETURN, state: "s1", code_challenge: b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(VERIFIER))), code_challenge_method: "S256" };
  });
  afterEach(() => h.stop());
  const allow = (over: object = {}, as = VIEWER) => h.json("/admin/api/signin", { ...post({ request: ask, allow: true, notes: true, ...over }), as });
  const code = async (over: object = {}) => new URL((await allow(over)).body.go).searchParams.get("code")!;
  const swap = (c: string, over: Record<string, string> = {}) => h.json("/oauth/token", form({ grant_type: "authorization_code", client_id: app, code: c, redirect_uri: RETURN, code_verifier: VERIFIER, ...over }));
  const renew = (refresh_token: string) => h.json("/oauth/token", form({ grant_type: "refresh_token", client_id: app, refresh_token }));
  const tools = async (token: string) => { const r = await h.json("/mcp", { ...list, token }); return r.status === 200 ? r.body.result.tools.map((t: { name: string }) => t.name) as string[] : r.status; };

  it("tells an assistant where to sign in, and walks it through", async () => {
    const no = await h.fetch("/mcp", list);
    expect(no.status).toBe(401);
    const where = /resource_metadata="([^"]+)"/.exec(no.headers.get("www-authenticate")!)![1]!;
    const { authorization_servers: [at], resource } = (await h.json(new URL(where).pathname)).body;
    expect(resource).toBe(`${at}/mcp`);
    const meta = (await h.json("/.well-known/oauth-authorization-server")).body;
    expect(meta).toMatchObject({ issuer: at, authorization_endpoint: `${at}/admin/authorize`, code_challenge_methods_supported: ["S256"] });
    const go = await h.fetch(`/admin/authorize?${new URLSearchParams({ ...ask, resource })}`);
    expect(go.status).toBe(302);
    expect(Object.fromEntries(new URLSearchParams(decodeURIComponent(go.headers.get("location")!.split("/allow/")[1]!)))).toMatchObject({ client_id: app, state: "s1" });
    expect((await h.json(`/admin/api/signin?${new URLSearchParams(ask)}`, { as: VIEWER })).body).toEqual({ request: ask, name: "Fictional Assistant", goes_to: "assistant.example.test", local: false, notes: true });
    const back = new URL((await allow()).body.go);
    expect([back.origin + back.pathname, back.searchParams.get("state"), back.searchParams.get("iss")]).toEqual([RETURN, "s1", at]);
    const r = await swap(back.searchParams.get("code")!);
    expect(r.res.headers.get("cache-control")).toBe("no-store");
    expect(r.body).toMatchObject({ token_type: "Bearer", scope: "read" });
    expect(await tools(r.body.access_token)).toContain("search_notes");
    expect((await h.json("/admin/api/overview", { token: r.body.access_token })).status).toBe(403);
    expect((await h.json("/pipeline/submissions", { ...post({}), token: r.body.access_token })).status).toBe(403);
    // Only hashes are kept.
    expect(JSON.stringify([await h.db.all("SELECT * FROM signin_grants"), await h.db.all("SELECT * FROM api_tokens")])).not.toContain(r.body.refresh_token);
  });

  it("gives notes only to someone who agreed to them, and nothing after a no", async () => {
    expect(await tools((await swap(await code({ notes: false }))).body.access_token)).not.toContain("search_notes");
    const no = new URL((await allow({ allow: false })).body.go);
    expect([no.searchParams.get("error"), no.searchParams.get("code")]).toEqual(["access_denied", null]);
  });

  it("refuses a request it can't trust", async () => {
    for (const over of [{ redirect_uri: "https://evil.example.test/cb" }, { client_id: "made-up" }, { code_challenge_method: "plain" }, { code_challenge: "" }, { response_type: "token" }, { resource: "https://other.example.test/mcp" }])
      expect((await allow({ request: { ...ask, ...over } })).status, JSON.stringify(over)).toBe(400);
    expect((await h.json("/admin/api/signin", post({ request: ask, allow: true }))).status).toBe(401);
    expect((await h.json("/admin/api/signin", { ...post({ request: ask, allow: true }), as: "stranger@example.test" })).status).toBe(403);
    const cross = post({ request: ask, allow: true });
    expect((await h.json("/admin/api/signin", { ...cross, headers: { ...cross.headers, "sec-fetch-site": "cross-site" }, as: VIEWER })).status).toBe(403);
    for (const redirect_uris of [[], ["javascript:alert(1)"], [RETURN, "http://x.test/"], "x"]) expect((await h.json("/oauth/register", post({ redirect_uris }))).status).toBe(400);
  });

  it("never shows one app while allowing another", async () => {
    const other = (await h.json("/oauth/register", post({ client_name: "Other", redirect_uris: ["https://evil.example.test/cb"] }))).body.client_id;
    const both = `${new URLSearchParams(ask)}&${new URLSearchParams({ client_id: other, redirect_uri: "https://evil.example.test/cb" })}`;
    expect((await h.fetch(`/admin/authorize?${both}`)).status).toBe(400);
    expect((await h.json(`/admin/api/signin?${both}`, { as: VIEWER })).status).toBe(400);
    // What the page sends back is what it was shown.
    const shown = (await h.json(`/admin/api/signin?${new URLSearchParams(ask)}`, { as: VIEWER })).body;
    expect(new URL((await allow({ request: shown.request })).body.go).host).toBe(shown.goes_to);
  });

  it("uses a code once, for the app and address it was made for", async () => {
    for (const over of [{ client_id: "other" }, { redirect_uri: `${RETURN}2` }, { code_verifier: "x".repeat(43) }, { code_verifier: "" }] as Record<string, string>[]) expect((await swap(await code(), over)).body.error, JSON.stringify(over)).toBe("invalid_grant");
    const c = await code();
    const both = await Promise.all([swap(c), swap(c)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    const late = await code();
    await h.db.run("UPDATE signin_codes SET expires_at = '2020-01-01T00:00:00.000Z'");
    expect((await swap(late)).status).toBe(400);
  });

  it("renews a key, spots a stolen one, and stops when it's revoked or the person leaves", async () => {
    const one = (await swap(await code())).body;
    const two = (await renew(one.refresh_token)).body;
    expect([await tools(one.access_token), Array.isArray(await tools(two.access_token))]).toEqual([401, true]);
    // The old one again straight away is an app asking twice. Later, it's theft, so both stop.
    expect((await renew(one.refresh_token)).status).toBe(400);
    expect(Array.isArray(await tools(two.access_token))).toBe(true);
    await h.db.run("UPDATE signin_grants SET renewed_at = '2026-01-01T00:00:00.000Z'");
    expect((await renew(one.refresh_token)).status).toBe(400);
    expect(await tools(two.access_token)).toBe(401);
    expect((await renew(two.refresh_token)).status).toBe(400);

    const three = (await swap(await code())).body;
    const key = (await h.json("/admin/api/tokens", { as: ADMIN })).body.tokens.find((t: { signed_in: number; revoked_at: string | null }) => t.signed_in && !t.revoked_at);
    expect(key.name).toMatch(/^Fictional Assistant, for /);
    await h.json(`/admin/api/tokens/${key.id}`, { method: "DELETE", as: ADMIN });
    expect([await tools(three.access_token), (await renew(three.refresh_token)).status]).toEqual([401, 400]);

    const four = (await swap(await code())).body;
    await h.db.run("UPDATE users SET active = 0 WHERE email = ?", [VIEWER]);
    expect([await tools(four.access_token), (await renew(four.refresh_token)).status]).toEqual([401, 400]);
  });

  it("clears out apps nobody allowed and caps how many can wait", async () => {
    await h.db.run("UPDATE signin_apps SET created_at = '2026-01-01T00:00:00.000Z'");
    await h.json("/oauth/register", post({ redirect_uris: [RETURN] }));
    expect(await h.db.first("SELECT COUNT(*) AS n FROM signin_apps")).toEqual({ n: 1 });
    await h.db.run("INSERT INTO signin_apps (id, name, redirect_uris, created_at) SELECT 'x' || value, 'x', '[]', ? FROM json_each(?)", [new Date().toISOString(), JSON.stringify(Array.from({ length: 200 }, (_, i) => i))]);
    // A flood pushes out the oldest, never the newest, so nobody can shut the door on everyone else.
    const { client_id } = (await h.json("/oauth/register", post({ redirect_uris: [RETURN] }))).body;
    expect(await h.db.first("SELECT COUNT(*) AS n FROM signin_apps")).toEqual({ n: 200 });
    expect((await h.json(`/admin/api/signin?${new URLSearchParams({ ...ask, client_id })}`, { as: VIEWER })).status).toBe(200);
  });
});
