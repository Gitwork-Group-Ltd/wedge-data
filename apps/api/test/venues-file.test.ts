import { isOtherSport, tidyRow } from "../src/services/imports.js";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JavaScript, no types
import { hubFile, phone, website } from "../scripts/venues-file.mjs";
import { checkVenueRows } from "../src/services/imports.js";

// Every venue here is made up.
const v = (id: string, name: string, more: object = {}) => ({ id, name, lat: 1, lon: Number(id) / 10, confidence: 0.9, status: "open", address: "1 TEST LANE", locality: "TESTHAM", region: "GB-ENG", postcode: `te1 ${id}st`, country: "GB", phone: "+441234567890", website: `https://club${id}.example.test/`, from: ["meta"], ...more });
const build = (rows: object[]) => hubFile(rows, { area: "Test", release: "2026-12-16.0", checked: "2026-12-23", countries: ["GB"] });
const names = (f: any) => f.venues.flatMap((l: any) => l.rows.map((r: any) => r.values.name));

it("tidies what public lists get wrong", () => {
  const row = (name: string, phone?: string) => tidyRow({ id: { system: "x", value: "1" }, values: { name, ...(phone && { phone }) } } as never).values;
  expect(row("⛳ Fictional Golf Club ⛳️", "+10515800300")).toEqual({ name: "Fictional Golf Club" });
  expect(row("Course No 1 Ⓡ 2", "+12125550100")).toEqual({ name: "Course No 1 Ⓡ 2", phone: "+12125550100" });
});

it("knows other sports with golf in the name", () => {
  for (const n of ["Fictional Frisbeegolfklubb", "Pretend Disc Golf Course", "Swin-Golf Imaginaire", "Footgolfpark", "架空グラウンド・ゴルフ場", "架空マレットゴルフ場", "가상파크골프장"]) expect(isOtherSport(n), n).toBe(true);
  for (const n of ["Fictional Golf and Footgolf", "Winged Foot Golf Club", "Pretendfoot Golf Club", "Swinford Golf Club", "Imaginary Heath", "架空パークゴルフ倶楽部ゴルフコース", "에스파크골프리조트"]) expect(isOtherSport(n), n).toBe(false);
});

describe("venue file", () => {
  it("keeps courses and leaves out shops, coaches, closed clubs and other countries", () => {
    const { file, left } = build([
      v("1", "Fictional Heath Golf Club"), v("2", "Madeup Golf Course and Driving Range"), v("3", "Pretend Golf Shop"), v("4", "A Person PGA Golf Professional"), v("5", "Imaginary Golf Travel"),
      v("6", "Gone Golf Club", { status: "permanently_closed" }), v("7", "Autre Golf Club", { country: "FR" }), v("8", "A Person", { website: "https://golf.example.test" }), v("9", "Testmaker Golf Academy"),
    ]);
    expect(names(file)).toEqual(["Fictional Heath Golf Club", "Madeup Golf Course and Driving Range"]);
    expect(Object.values(left as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(7);
  });
  it("finds courses filed under another heading, and asks more of them", () => {
    const under = (id: string, name: string, kind: string | null, more: object = {}) => v(id, name, { kind, ...more });
    const { file } = hubFile([
      under("1", "Fictional Dunes Golf Club", "hotel"), under("2", "Imaginary Oaks Country Club", "social_or_community_service", { country: "US" }), under("3", "Pretend Country Club", "social_or_community_service"),
      under("4", "Madeup Golf Club", "sporting_goods_store"), under("5", "Unsure Golf Club", null, { confidence: 0.8, website: null }), under("6", "Fictional Bahnengolfclub", "sport_league"), under("7", "Golf Course Road Suites", "hotel"),
    ], { area: "Test", release: "2026-12-16.0", checked: "2026-12-23" });
    expect(names(file)).toEqual(["Fictional Dunes Golf Club", "Imaginary Oaks Country Club"]);
  });
  it("takes a course whose name doesn't say golf, in North America only", () => {
    const us = (id: string, name: string, more: object = {}) => v(id, name, { country: "US", confidence: 0.95, website: "https://club.example.test/", ...more });
    const { file } = hubFile([us("1", "Imaginary River Club"), us("2", "Imaginary River Tennis Club"), us("3", "Pretend Valley Club", { country: "NZ" }), us("4", "Madeup Creek", { website: null }), us("5", "Somebody"), us("6", "TPC Imaginary", { country: "MY", website: null, confidence: 0.8 }), us("7", "Pretendhurst No. 4"), us("8", "17th Hole TPC Imaginary"), us("10", "Winged Foot Golf Club", { lat: 9 }), us("11", "Somewhere Famous", { checked: true, lat: 12 }), us("9", "A Person PGA Golf Course Lessons")], { area: "Test", release: "2026-12-16.0", checked: "2026-12-23" });
    expect(names(file).sort()).toEqual(["Imaginary River Club", "Pretendhurst No. 4", "Somewhere Famous", "TPC Imaginary", "Winged Foot Golf Club"]);
  });
  it("believes a company register only when it's nearly certain", () => {
    const only = (id: string, name: string, more: object = {}) => v(id, name, { from: ["BrightQuery", "Overture"], confidence: 0.99, website: "https://club.example.test/", ...more });
    const { file } = build([only("1", "Golf Club D'inventé E.v."), only("2", "Fictional Links Golf Club", { confidence: 0.9 }), only("3", "Madeup Golf Club", { website: null }), only("4", "Imaginary Golf Holdings")]);
    expect(names(file)).toEqual(["Golf Club d'Inventé e.V."]);
  });
  it("believes a company register sooner when the club has a website of its own, and prefers any other listing", () => {
    const only = (id: string, name: string, more: object = {}) => v(id, name, { from: ["BrightQuery", "Overture"], kind: "sports_and_recreation", confidence: 0.92, ...more });
    expect(names(build([only("1", "Imaginary Downs Golf Club, Inc", { website: "https://imaginarydowns.example/" }), only("2", "Fictional Links Golf Club", { website: "https://accountants.example/" }), only("3", "Madeup Country Club Retirement Plan", { website: "https://madeupgolf.example/", country: "US" })]).file)).toEqual(["Imaginary Downs Golf Club"]);
    expect(build([only("1", "Fictional Heath Golf Club", { website: "https://fictionalheath.example/", confidence: 0.99, postcode: "TE1 1ST" }), v("2", "Fictional Heath Golf Club", { confidence: 0.8, postcode: "TE1 1ST" })]).file.venues[0].rows.map((r: any) => r.id.value)).toEqual(["2"]);
  });
  it("joins the same club pinned twice, but not two clubs with one postcode", () => {
    const { file } = build([v("1", "Fictional Heath Golf Club", { postcode: "TE1 1ST" }), v("2", "Fictional Heath GC", { postcode: "te11st", confidence: 0.7 }), v("3", "Imaginary Downs Golf Club", { postcode: "TE1 1ST" })]);
    expect(names(file)).toEqual(["Fictional Heath Golf Club", "Imaginary Downs Golf Club"]);
  });
  it("keeps Foursquare rows apart under their own licence, and passes the hub's checks", () => {
    const { file } = build([v("1", "Fictional Heath Golf Club"), v("2", "Imaginary Downs Golf Club", { from: ["Foursquare", "meta"] })]);
    expect(file.sources.map((s: any) => s.licence)).toEqual(["CDLA-Permissive-2.0", "Apache-2.0"]);
    expect(checkVenueRows(file.venues[0].rows)[0]!.values).toMatchObject({ address: "1 Test Lane", locality: "Testham", postcode: "TE1 1ST", region: "England" });
  });
  it("leaves out mobiles, social pages and tracking", () => {
    expect(phone("+44 7700 900000", "GB")).toBeNull();
    expect(phone("+61 412 345 678", "AU")).toBeNull();
    expect(phone("+61 2 9999 9999", "AU")).toBe("+61299999999");
    expect(phone("+44 1234 567890", "GB")).toBe("+441234567890");
    expect(website("https://www.facebook.com/club")).toBeNull();
    expect(website("https://club.example.test/golf?utm_source=x")).toBe("https://club.example.test/golf");
    expect(website("javascript:alert(1)")).toBeNull();
  });
});
