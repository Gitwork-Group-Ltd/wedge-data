import { describe, expect, it } from "vitest";
import { serveFiles } from "../src/lib/files.js";

describe("admin files", () => {
  const get = serveFiles({ "/admin/": ["text/html", "page"], "/admin/assets/a.js": ["text/javascript", "code"] }, async () => new Response("api"));
  const ask = (path: string, method = "GET") => get(new Request(`https://hub.test${path}`, { method }), {} as never, {} as never);

  it("serves only its own files, with strict headers, and passes the rest to the API", async () => {
    const page = await ask("/admin/");
    expect(await page.text()).toBe("page");
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(page.headers.get("cache-control")).toBe("no-cache");
    expect((await ask("/admin/assets/a.js")).headers.get("cache-control")).toContain("immutable");
    expect((await ask("/")).headers.get("location")).toBe("/admin/");
    for (const p of ["/admin/api/me", "/v1/equipment", "/constructor", "/__proto__"]) expect(await (await ask(p)).text()).toBe("api");
    expect(await (await ask("/admin/", "POST")).text()).toBe("api");
  });
});
