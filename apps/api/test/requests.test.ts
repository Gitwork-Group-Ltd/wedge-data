/** What people asked for, matched to what we hold. Every name here is made up. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { D1Adapter } from "../src/lib/db.js";
import { collectDue } from "../src/services/integrations.js";
import { pickMatch } from "../src/services/requests.js";
import { ADMIN, harness, post, VIEWER, type Harness } from "./helpers.js";

const club = (id: string, name: string, locality: string | null = null) => ({ id, name, locality });
describe("which venue a request means", () => {
  it("is sure only when one stands out in a known country", () => {
    const list = [club("a", "Imaginary Park Golf Club"), club("b", "Madeup Heath Golf Club", "Eastham"), club("c", "Madeup Heath Golf Course", "Westham")];
    expect(pickMatch("imaginary park", "GB", null, list)).toEqual({ sure: true, id: "a" });
    expect(pickMatch("Imaginery Park GC", "GB", null, list)).toMatchObject({ id: "a" });
    expect(pickMatch("imaginary park", null, null, list)).toEqual({ sure: false, id: "a" });
    expect(pickMatch("Madeup Heath", "GB", null, list)!.sure).toBe(false);
    expect(pickMatch("Madeup Heath", "GB", "near Westham", list)).toEqual({ sure: true, id: "c" });
    expect(pickMatch("Somewhere Else", "GB", null, list)).toBeNull();
  });
});

describe("requests", () => {
  let h: Harness;
  beforeEach(async () => { h = await harness(); });
  afterEach(() => h.stop());
  it("are kept without anything personal, matched by the timer, and listed most wanted first", async () => {
    const now = new Date().toISOString();
    await h.db.run("INSERT INTO venues (id, status, name, normalised_name, country_code, latitude, longitude, is_fixture, created_at, updated_at) VALUES ('v1', 'published', 'Imaginary Park Golf Club', 'imaginary park golf club', 'GB', 51, -1, 1, ?1, ?1)", [now]);
    const { token } = (await h.json("/admin/api/tokens", { ...post({ name: "app", scope: "intake" }), as: ADMIN })).body;
    const r = await h.json("/intake/course-requests", { ...post({ requests: [{ name: "Imaginary Park", country: "United Kingdom", count: 3, email: "x@example.test" }, { name: "Nowhere Dunes", country: "GB", count: 9 }, { name: "me@example.test" }] }), token });
    expect(r.body).toEqual({ received: 3, kept: 2, left_out: 1 });
    await collectDue(h.env, new D1Adapter(h.env.CORE_DB));
    const all = (await h.json("/admin/api/requests", { as: VIEWER })).body;
    expect(all.requests).toMatchObject([{ name: "Nowhere Dunes", count: 9, found: "none", venue_name: null }, { name: "Imaginary Park", count: 3, found: "held", venue_id: "v1", venue_name: "Imaginary Park Golf Club" }]);
    expect(all.counts).toEqual(expect.arrayContaining([{ found: "held", n: 1, asks: 3 }, { found: "none", n: 1, asks: 9 }]));
    expect((await h.json("/admin/api/requests?found=held&q=park&country=GB", { as: VIEWER })).body.total).toBe(1);
    expect((await h.json("/admin/api/requests?q=%25", { as: VIEWER })).status).toBe(200);
    expect((await h.json("/admin/api/requests")).status).toBe(401);
    const key = (await h.json("/admin/api/tokens", { ...post({ name: "read", scope: "read_api" }), as: ADMIN })).body.token;
    const ask = await h.json("/mcp", { ...post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "most_requested_courses", arguments: { country: "gb" } } }), token: key });
    expect(JSON.parse(ask.body.result.content[0].text).requests).toMatchObject([{ name: "Nowhere Dunes", our_venue_id: null }, { name: "Imaginary Park", our_venue_id: "v1", times_asked: 3 }]);
  });
});
