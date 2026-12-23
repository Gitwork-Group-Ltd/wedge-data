import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ADMIN, courseClaims, fixtureSource, harness, post, put, REVIEWER, seedVenue, submitCourse, VIEWER, type Harness } from "./helpers.js";

let h: Harness;
let ids: Awaited<ReturnType<typeof seedVenue>>;
const SECRET = "s3cret-value-that-must-not-leak";

beforeAll(async () => {
  h = await harness({ INTEGRATION_ACME_KEY: SECRET } as object);
  ids = await seedVenue(h);
});
afterAll(() => h.stop());
afterEach(() => vi.unstubAllGlobals());

let n = 0;
const base = () => ({ name: `Fictional API ${++n}`, kind: "api", purpose: "import", source_id: ids.sourceId, url: "https://api.example.test/courses", auth_type: "none" });
const add = (over: object = {}) => h.json("/admin/api/integrations", { ...post({ ...base(), ...over }), as: ADMIN });
const act = (id: string, what: string, body: object = {}) => h.json(`/admin/api/integrations/${id}/${what}`, { ...post(body), as: ADMIN });
const source = async (over: object, status: string | null = "approved") => {
  const s = await h.json("/admin/api/sources", { ...post({ ...fixtureSource, name: `Fictional source ${++n}`, ...over }), as: ADMIN });
  if (status) await h.json(`/admin/api/sources/${s.body.id}/review`, { ...post({ status }), as: ADMIN });
  return s.body.id as string;
};
const stub = (res: () => Response | Promise<Response>) => {
  const f = vi.fn(async (_url: string, _init: RequestInit) => res());
  vi.stubGlobal("fetch", f);
  return f;
};

describe("adding an integration", () => {
  it("is for admins only, and never for tokens", async () => {
    for (const as of [VIEWER, REVIEWER]) expect((await h.fetch("/admin/api/integrations", { ...post(base()), as })).status).toBe(403);
    expect((await h.fetch("/admin/api/integrations", { ...post(base()), token: h.tokens.pipeline })).status).toBe(403);
  });

  it("refuses private, insecure and credential-bearing addresses", async () => {
    for (const url of ["http://api.example.test", "https://localhost/x", "https://127.0.0.1/", "https://2130706433/", "https://[::1]/", "https://metadata.google.internal/", "https://db.local/", "https://u:p@example.test/", "https://example.test:8443/", "https://example.test/?api_key=abc", "ftp://example.test", "nope"]) {
      expect((await add({ url })).status, url).toBe(400);
    }
  });

  it("only accepts secret names reserved for integrations, so it can't read other settings", async () => {
    for (const secret_name of ["ACCESS_AUD", "BOOTSTRAP_ADMIN_EMAIL", "sk-live-123", "INTEGRATION_lower"]) expect((await add({ auth_type: "bearer", secret_name })).status).toBe(400);
  });

  it("starts switched off and needs a passing test first", async () => {
    const i = await add();
    expect(i.body.enabled).toBe(false);
    expect((await act(i.body.id, "enabled", { enabled: true })).body.error.code).toBe("not_tested");
    stub(() => Response.json([{ name: "Fictional", holes: 18 }]));
    expect((await act(i.body.id, "test")).body).toMatchObject({ ok: true, found: ["name", "holes"] });
    expect((await act(i.body.id, "enabled", { enabled: true })).status).toBe(200);
    // An edit switches it off again.
    await h.json(`/admin/api/integrations/${i.body.id}`, { ...put({ ...base(), url: "https://other.example.test/" }), as: ADMIN });
    const row = (await h.json("/admin/api/integrations", { as: VIEWER })).body.integrations.find((x: any) => x.id === i.body.id);
    expect(row).toMatchObject({ enabled: 0, last_check_ok: null });
  });
});

describe("source terms decide what an integration may do", () => {
  it("makes no request while terms are unreviewed or storage isn't allowed", async () => {
    const f = stub(() => Response.json({}));
    const unreviewed = await add({ source_id: await source({}, null) });
    const noStore = await source({ can_store: false });
    expect((await act(unreviewed.body.id, "test")).status).toBe(403);
    expect((await act((await add({ source_id: noStore })).body.id, "test")).status).toBe(403);
    expect(f).not.toHaveBeenCalled();
    // Compare-only stores nothing, so it is allowed once the terms are reviewed.
    expect((await act((await add({ source_id: noStore, purpose: "compare" })).body.id, "test")).body.ok).toBe(true);
  });
});

describe("testing a connection", () => {
  it("sends the secret in the chosen header, follows no redirects, and leaks nothing", async () => {
    const f = stub(() => Response.json({ ok: 1 }));
    const i = await add({ auth_type: "header", auth_header: "X-Api-Key", secret_name: "INTEGRATION_ACME_KEY" });
    const r = await act(i.body.id, "test");
    expect(r.body.ok).toBe(true);
    expect(f.mock.calls[0]![1]).toMatchObject({ redirect: "manual", headers: { "X-Api-Key": SECRET } });
    const seen = JSON.stringify([r.body, (await h.json("/admin/api/integrations", { as: ADMIN })).body, await h.db.all("SELECT * FROM audit_log"), await h.db.all("SELECT * FROM integrations")]);
    expect(seen).not.toContain(SECRET);
    h.env.SITE_GAP_MS = "60000";
    expect((await act(i.body.id, "test")).body.error.code).toBe("too_soon");
    h.env.SITE_GAP_MS = "0";
  });

  it("reports missing secrets, redirects, refusals and bad answers plainly", async () => {
    const cases: [object, () => Response | Promise<Response>, RegExp][] = [
      [{ auth_type: "bearer", secret_name: "INTEGRATION_NOT_SET" }, () => Response.json({}), /isn't set/],
      [{}, () => new Response(null, { status: 302, headers: { location: "https://evil.test" } }), /Redirects/],
      [{}, () => new Response("no", { status: 401 }), /Refused/],
      [{}, () => new Response("<html>", { status: 200 }), /not with JSON/],
      [{}, () => Promise.reject(new TypeError("connect")), /Couldn't connect/],
    ];
    for (const [over, res, want] of cases) {
      stub(res);
      const r = await act((await add(over)).body.id, "test");
      expect(r.body.ok).toBe(false);
      expect(r.body.detail).toMatch(want);
    }
  });

  it("stops reading an oversized answer", async () => {
    stub(() => new Response("x".repeat(900_000)));
    expect((await act((await add()).body.id, "test")).body).toMatchObject({ ok: true, found: [] });
  });
});

describe("systems that send data to us", () => {
  it("get a key that works for their own source only, and stops when switched off", async () => {
    const other = await source({});
    const i = await add({ kind: "push", source_id: other });
    expect(i.status).toBe(201);
    const key = (await act(i.body.id, "key")).body.token as string;
    const record = (source_id: string, k: string) => h.json("/pipeline/source-records", { ...post({ source_id, fetched_at: "2026-12-20T00:00:00Z", idempotency_key: k }), token: key });

    expect((await record(other, "push-1")).status).toBe(403); // still off
    await act(i.body.id, "enabled", { enabled: true });
    const own = await record(other, "push-1");
    expect(own.status).toBe(201);
    expect((await record(ids.sourceId, "push-2")).status).toBe(403); // someone else's source
    // A second connection on the same source has received nothing, and must not claim otherwise.
    const idle = await add({ kind: "push", source_id: other });
    await act(idle.body.id, "enabled", { enabled: true });
    const rows = (await h.json("/admin/api/integrations", { as: VIEWER })).body.integrations;
    expect(rows.find((x: any) => x.id === i.body.id)).toMatchObject({ records: 1, tone: "on" });
    expect(rows.find((x: any) => x.id === idle.body.id)).toMatchObject({ records: 0, last_record_at: null, tone: "partly" });

    const propose = (rec: string, k: string) => h.json("/pipeline/proposals", { ...post({ idempotency_key: k, title: "Fictional push", root_type: "course", venue_id: ids.venueId, claims: courseClaims(rec) }), token: key });
    expect((await propose(ids.recordId, "push-a")).status).toBe(403); // borrowing another source's record
    expect((await propose(own.body.id, "push-b")).body.created).toBe(true);
    expect((await h.fetch("/v1/courses", { token: key })).status).toBe(403);

    await act(i.body.id, "enabled", { enabled: false });
    expect((await record(other, "push-3")).status).toBe(403);
  });

  it("can't have their source swapped after keys are issued", async () => {
    const i = await add({ kind: "push" });
    const r = await h.json(`/admin/api/integrations/${i.body.id}`, { ...put({ ...base(), kind: "push", source_id: await source({}) }), as: ADMIN });
    expect(r.body.error.code).toBe("fixed_field");
  });
});

describe("data map and outputs", () => {
  it("maps live figures, and never claims a connection works when nothing flows", async () => {
    stub(() => Response.json({}));
    const fetching = await add({ name: "Map fetch" });
    await act(fetching.body.id, "test");
    await act(fetching.body.id, "enabled", { enabled: true });
    const push = await add({ name: "Map push", kind: "push", source_id: await source({}) });
    await act(push.body.id, "enabled", { enabled: true });
    await add({ name: "Map compare", purpose: "compare", source_id: await source({ can_store: false }) });

    const map = (await h.json("/admin/api/map", { as: VIEWER })).body;
    const input = (label: string) => map.inputs.find((x: any) => x.label === label);
    expect(input("Map fetch")).toMatchObject({ to: "agent", tag: "API", tone: "partly", status: "Ready, not run yet" });
    expect(input("Map push")).toMatchObject({ to: "review", tag: "SENDS", tone: "partly", status: "Ready, nothing received yet" });
    expect(input("Map compare")).toMatchObject({ to: "hub", tag: "COMPARE", tone: "off" });
    expect(map.hub).toMatchObject({ venues: 1, courses: 0 });
    expect(map.review.proposals).toBeGreaterThan(0);
    expect(map.outputs.map((o: any) => [o.id, o.tone])).toEqual([["api", "on"], ["changes", "on"], ["export", "on"], ["assistants", "on"], ["hooks", "off"], ["osm", "off"]]);

    // Losing the source's approval shows straight away.
    const row = (await h.json("/admin/api/integrations", { as: ADMIN })).body.integrations.find((x: any) => x.name === "Map push");
    await h.json(`/admin/api/sources/${row.source_id}/review`, { ...post({ status: "rejected" }), as: ADMIN });
    const after = (await h.json("/admin/api/map", { as: VIEWER })).body.inputs.find((x: any) => x.label === "Map push");
    expect(after).toMatchObject({ tone: "off", status: "Source needs approval" });
  });

  it("lists venues and exports full courses page by page", async () => {
    const read = { token: h.tokens.read_api };
    for (const k of ["x1", "x2", "x3"]) {
      const p = await submitCourse(h, ids, k, courseClaims(ids.recordId, { name: `Fictional ${k}` }));
      await h.json(`/admin/api/proposals/${p.body.id}/publish`, { ...post({ approve_all: true }), as: REVIEWER });
    }
    expect((await h.json("/v1/venues?q=fictional", read)).body.data[0]).toMatchObject({ name: "Fictional Links Golf Club", course_count: 3 });
    const seen: string[] = [];
    let cursor: string | null = "";
    let pages = 0;
    do {
      const r: any = (await h.json(`/v1/export/courses?limit=2&cursor=${cursor}`, read)).body;
      seen.push(...r.data.map((c: any) => c.values.name));
      expect(r.attribution).toHaveLength(1);
      expect(JSON.stringify(r)).not.toContain(REVIEWER);
      expect(r.data[0].holes[0]).toMatchObject({ number: 1, values: { par: 4 } });
      cursor = r.next_cursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(2);
    expect(seen.sort()).toEqual(["Fictional x1", "Fictional x2", "Fictional x3"]);
    expect((await h.fetch("/v1/export/courses")).status).toBe(401);
  });
});
