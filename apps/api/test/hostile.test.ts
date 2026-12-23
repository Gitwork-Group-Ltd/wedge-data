import { describe, expect, it } from "vitest";
import { dropEmails, readFeed, readHtml } from "../src/lib/page.js";

/** Pages are untrusted: a hostile one must not be able to stall the Worker. */
describe("hostile pages stay cheap to read", () => {
  const big = (s: string) => s.repeat(Math.ceil(700_000 / s.length));
  it.each([["scripts", "<script "], ["comments", "<!--"], ["links", '<a href="'], ["open links", '<a href="/x">'], ["brackets", "<"], ["emails", "a.b-c@d-e."], ["spaces", " \n"], ["entities", "&#"], ["titles", "<title "], ["words", "a"], ["mixed tags", "<svg><iframe>"]])("unclosed %s", (_, s) => {
    const t = performance.now();
    readHtml(big(s), "https://x.example.test/");
    expect(performance.now() - t).toBeLessThan(1000);
  });
  it.each([["items", "<item>"], ["cdata", "<item><![CDATA["], ["links", "<item><link "]])("feed with unclosed %s", (_, s) => {
    const t = performance.now();
    readFeed(`<rss>${big(s)}`, "https://x.example.test/");
    expect(performance.now() - t).toBeLessThan(1000);
  });
  it("finishes on a long run of near-emails", () => {
    const t = performance.now();
    dropEmails(big("a@b-"));
    expect(performance.now() - t).toBeLessThan(1000);
  });
});
