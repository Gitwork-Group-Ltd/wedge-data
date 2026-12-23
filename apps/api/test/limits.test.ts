/** Things that went wrong once under review: hostile text, odd ordering, and Cloudflare's own limits. Fictional data only. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { plain, readBody, type Mapping } from "@hub/schema";
import { D1Adapter, type SqlDb } from "../src/lib/db.js";
import { chunkJson } from "../src/lib/ids.js";
import { redact } from "../src/services/brain.js";
import { deliverDue } from "../src/services/hooks.js";
import { collectDue } from "../src/services/integrations.js";
import { ADMIN, fixtureSource, harness, post, put, REVIEWER, type Harness } from "./helpers.js";

describe("text made to be slow", () => {
  const size = 400_000;
  const fill = (s: string) => s.repeat(Math.ceil(size / s.length));
  it.each<[string, () => unknown]>([
    ["unfinished tags", () => [plain(`<b>${fill("<li ")}`), plain(`<b>${fill("<style ")}`), plain(`<b>${fill("<br ")}`)]],
    ["unfinished feed links", () => [readBody(`<rss><item>${fill("<link ")}`, ""), readBody(`<rss><item><link rel='x'>${fill("<link href='")}`, "")]],
    ["a wide heading over many short rows", () => readBody(`${",".repeat(4000)}\n${fill("a\n")}`, "text/csv")],
    ["things that nearly look like keys", () => ["a+", "eyJ-", "eyJaaaaaaaaaaaa-", "secret:", "sk-", "://a:", "-----BEGIN ", "password "].map((s) => redact(fill(s)))],
  ])("%s", (_name, work) => {
    const at = performance.now();
    work();
    expect(performance.now() - at).toBeLessThan(2500);
  });
  it("still finds what it should", () => {
    expect(redact(`x-eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmaWN0aW9uYWwifQ.c2ln and https://docs.example.test/a-long-page-name.html`).text).toBe("x-[removed] and https://docs.example.test/a-long-page-name.html");
    expect(plain('<li class="a">One<li>Two<style type="x">p{}</style>')).toBe("- One\n- Two");
    expect(plain('<p>Kept</p><script data-a="x<y">var dropped = 1;</script>')).toBe("Kept");
    const atom = `<feed><entry><id>1</id><title>T</title><link rel="http://x.example.test/related" href="https://x.example.test/no"/><link rel="alternate" href="https://x.example.test/yes"/></entry></feed>`;
    expect(readBody(atom, "")!.body).toMatchObject([{ link: "https://x.example.test/yes" }]);
  });
  it("splits lists by size, keeping every item once", () => {
    const items = ["é".repeat(10), "b", "c".repeat(30), "d"];
    const parts = chunkJson(items, 25);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.flatMap((p) => JSON.parse(p))).toEqual(items);
    expect(chunkJson([])).toEqual([]);
  });
});

describe("imports and timers", () => {
  let h: Harness, source: string;
  const M: Mapping = { entity: "venue", list: "data", id: "id", system: "acme", fields: { name: { from: "name" }, country_code: { is: "GB" }, latitude: { from: "lat" }, longitude: { from: "lon" } }, next: { how: "none" } };
  const answer = (f: (url: string) => unknown) => vi.stubGlobal("fetch", async (u: unknown) => { const v = f(String(u)); return v instanceof Response ? v : new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } }); });
  const connect = async (name: string, mapping: Mapping) => {
    const { id } = (await h.json("/admin/api/integrations", { ...post({ name, kind: "api", source_id: source, url: `https://${name}.example.test/clubs`, auth_type: "none", purpose: "import", mapping }), as: ADMIN })).body;
    await h.db.run("UPDATE integrations SET enabled = 1, last_check_ok = 1 WHERE id = ?", [id]);
    return id as string;
  };
  const run = async (id: string) => (await h.json(`/admin/api/integrations/${id}/run`, { ...post({}), as: ADMIN })).body;
  const publish = async (id: string) => h.json(`/admin/api/imports/${id}/publish`, { ...post({}), as: REVIEWER });
  beforeEach(async () => {
    h = await harness();
    source = (await h.json("/admin/api/sources", { ...post({ ...fixtureSource, name: "Acme" }), as: ADMIN })).body.id;
    await h.json(`/admin/api/sources/${source}/review`, { ...post({ status: "approved" }), as: ADMIN });
  });
  afterEach(async () => { vi.unstubAllGlobals(); await h.stop(); });

  it("matches venues we have, whatever order the records come in", async () => {
    const now = new Date().toISOString();
    const held = Array.from({ length: 2500 }, (_, k) => ({ id: `v${k}`, name: `Fictional ${k.toString(36)} Place`, lat: 50 + (k % 50) * 0.1, lon: -5 + Math.floor(k / 50) * 0.1 }));
    await h.db.run("INSERT INTO venues (id,status,name,normalised_name,country_code,latitude,longitude,is_fixture,created_at,updated_at) SELECT json_extract(value,'$.id'),'published',json_extract(value,'$.name'),json_extract(value,'$.id'),'GB',json_extract(value,'$.lat'),json_extract(value,'$.lon'),1,?,? FROM json_each(?)", [now, now, JSON.stringify(held)]);
    answer(() => ({ data: [held[2499]!, held[0]!, held[2450]!, held[1200]!].map((v, k) => ({ ...v, id: `t${k}` })) }));
    const r = await run(await connect("wide", M));
    expect((await publish(r.import_id)).body).toMatchObject({ published: 0, linked: 4, held: 0 });
  });

  it("follows a page_token, and lets go when a page can't be read", async () => {
    let n = 0;
    answer(() => ({ data: [{ id: `a${++n}`, name: `Fictional Club ${n}`, lat: 51 + n, lon: -1 }], ...(n < 3 ? { nextPageToken: `t${n}` } : {}) }));
    const id = await connect("tok", { ...M, next: { how: "cursor", at: "nextPageToken", param: "page_token" } });
    expect([(await run(id)).more, (await run(id)).more, (await run(id)).queued]).toEqual([true, true, 3]);
  });

  it("takes a correction to half of a source's own location", async () => {
    let lat = 51.5;
    answer(() => ({ data: [{ id: "a", name: "Fictional Club", lat, lon: -1 }] }));
    const id = await connect("lat", M);
    await publish((await run(id)).import_id);
    lat = 52.5;
    expect((await publish((await run(id)).import_id)).body).toMatchObject({ changed: 1 });
    expect(await h.db.first("SELECT latitude, longitude FROM venues")).toEqual({ latitude: 52.5, longitude: -1 });
  });

  it("refuses the same id twice in one part", async () => {
    const row = { id: { system: "acme", value: "same" }, values: { name: "Fictional One", country_code: "GB", latitude: 51, longitude: -1 } };
    const b = await h.json("/admin/api/imports", { ...post({ source_id: source, title: "t", fetched_at: "2026-12-20T00:00:00Z", file_hash: "f", parts: 1 }), as: REVIEWER });
    expect((await h.json(`/admin/api/imports/${b.body.id}/parts/1`, { ...put({ rows: [row, row] }), as: REVIEWER })).status).toBe(400);
  });

  it("keeps large notes whole", async () => {
    const { token } = (await h.json("/admin/api/tokens", { ...post({ name: "in", scope: "intake", shelf: "wiki" }), as: ADMIN })).body;
    const r = await h.json("/intake/notes", { ...post({ notes: Array.from({ length: 20 }, (_, i) => ({ id: `wiki:page:${i}`, title: "Fictional", body: "word ".repeat(39_000) })) }), token });
    expect(r.body).toMatchObject({ received: 20, saved: "changed" });
  });

  /** Counts every statement, the way D1 does, and stops at the free plan's 50. */
  const capped = (limit = 50): { db: SqlDb; env: Harness["env"]; used: () => number } => {
    let n = 0;
    const hit = (k: number) => { n += k; if (n > limit) throw new Error("too many queries"); };
    type St = { real: D1PreparedStatement } & Pick<D1PreparedStatement, "all" | "first" | "run"> & { bind(...a: unknown[]): St };
    const wrap = (real: D1PreparedStatement): St => ({ real, bind: (...a) => wrap(real.bind(...a)), all: () => { hit(1); return real.all(); }, first: ((c?: string) => { hit(1); return c === undefined ? real.first() : real.first(c); }) as St["first"], run: () => { hit(1); return real.run(); } });
    const d1 = { prepare: (q: string) => wrap(h.env.CORE_DB.prepare(q)), batch: (l: St[]) => { hit(l.length); return h.env.CORE_DB.batch(l.map((x) => x.real)); } } as unknown as D1Database;
    return { db: new D1Adapter(d1), env: { ...h.env, CORE_DB: d1 }, used: () => n };
  };

  it("collects inside the query limit, giving every connection its turn", async () => {
    answer((u) => { const p = Number(new URL(u).searchParams.get("page") ?? 1); return { data: Array.from({ length: 1000 }, (_, k) => ({ id: `${p}-${k}`, name: `Fictional ${p} ${k}`, lat: 51 + k / 1000, lon: -1 })) }; });
    const ids: string[] = [];
    for (const n of ["one", "two", "three"]) ids.push(await connect(n, { ...M, system: n, next: { how: "page", param: "page" } }));
    for (const _ of ids) { const c = capped(); await collectDue(c.env, c.db); expect(c.used()).toBeLessThan(45); }
    const seen = await h.db.all<{ page: number; last_run_ok: number }>("SELECT json_extract(sync_json, '$.page') AS page, last_run_ok FROM integrations");
    expect(seen).toEqual(ids.map(() => ({ page: 4, last_run_ok: 1 })));
  });

  it("moves on from a connection that gets cut short", async () => {
    answer(() => ({ data: [] }));
    await connect("one", M);
    await connect("two", { ...M, system: "two" });
    const c = capped(4);
    await collectDue(c.env, c.db).catch(() => {});
    const next = capped();
    await collectDue(next.env, next.db);
    expect((await h.db.all<{ d: string }>("SELECT last_run_detail AS d FROM integrations ORDER BY last_run_at")).map((x) => x.d)).toEqual(["Started, but didn't finish", expect.stringContaining("Nothing new")]);
  });

  it("tries again soon when the site was visited a moment ago", async () => {
    answer(() => ({ data: [] }));
    const id = await connect("one", M);
    await h.db.run("INSERT INTO site_visits (host, last_at) VALUES ('one.example.test', ?)", [new Date().toISOString()]);
    await collectDue({ ...h.env, SITE_GAP_MS: "60000" }, h.db);
    expect(await h.db.first("SELECT last_run_at, last_run_detail FROM integrations WHERE id = ?", [id])).toEqual({ last_run_at: null, last_run_detail: null });
  });

  it("isn't held up by receivers with nothing to be told", async () => {
    const now = new Date(Date.now() - 1000).toISOString();
    for (let k = 1; k <= 6; k++) await h.db.run("INSERT INTO hooks (id,name,url,style,roots,enabled,cursor,last_at,created_by,created_at,updated_at) VALUES (?1,?1,?2,'slack',?3,1,'',?4,'x',?5,?5)", [`h${k}`, `https://h${k}.example.test/`, k === 6 ? '["venue"]' : '["equipment"]', `2026-01-0${k}T00:00:00Z`, now]);
    await h.db.run("INSERT INTO publications (id,root_type,root_id,version,snapshot_json,snapshot_hash,published_by,published_at,is_fixture) VALUES ('p1','venue','v1',1,'{}','x','x',?,1)", [now]);
    const sent: string[] = [];
    answer((u) => { sent.push(u); return new Response("ok"); });
    await deliverDue(h.env, h.db);
    await deliverDue(h.env, h.db);
    expect(sent).toEqual(["https://h6.example.test/"]);
  });
});
