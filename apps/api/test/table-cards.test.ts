/** Scorecards as clubs really lay them out. Every club and number here is made up. */
import { describe, expect, it } from "vitest";
import { readCard } from "../../../agent/read.mjs";
import { readHtml } from "../src/lib/page.js";
import { checkEvidence, usualUnit, type Finding } from "../src/services/evidence.js";

const PAR = [4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 4, 3, 5, 4, 3, 4, 4, 5], LADIES = [5, 3, 5, 4, 4, 3, 4, 5, 4, 4, 4, 3, 5, 4, 3, 5, 4, 5];
const SI = [5, 17, 9, 1, 11, 15, 3, 7, 13, 6, 2, 18, 10, 4, 16, 8, 12, 14], LSI = [...SI].reverse();
const W = [391, 164, 512, 405, 367, 188, 422, 541, 378, 402, 433, 151, 498, 415, 172, 388, 366, 520], R = W.map((x) => x - 47);
const N = PAR.map((_, i) => i + 1);
const row = (c: (string | number)[], tag = "td") => `<tr>${c.map((x) => (String(x).startsWith("<t") ? x : `<${tag}>${x}</${tag}>`)).join("")}</tr>`;
const sum = (a: number[], from = 0, to = 18) => a.slice(from, to).reduce((x, y) => x + y, 0);

function read(html: string, about: { venue?: string; usual_unit?: string | null } | null = null) {
  const { text } = readHtml(html, "https://heath.example.test/");
  const found = readCard(text, about) as unknown as Finding[];
  // Whatever is read has to pass the hub's own check against the page.
  expect(found.map((f) => checkEvidence(f, text, about?.usual_unit)).filter(Boolean)).toEqual([]);
  const get = (type: string, field: string, tee?: string) => found.filter((f) => f.type === type && f.field === field && f.tee === tee).sort((a, b) => a.hole! - b.hole!).map((f) => f.value);
  return { found, text, get, tees: [...new Set(found.map((f) => f.tee).filter(Boolean))] };
}

describe("scorecards", () => {
  it("gives men and women their own par and stroke index", () => {
    const r = read(`<table><tr><td colspan="9"><p>Score Card</p></td></tr><tr><td>&nbsp;</td><td colspan="4">Mens</td><td colspan="3">Ladies</td></tr>
      ${row(["Hole", "White<br>Yards", "Yellow<br>Yards", "Par", "SI", "Red<br>Yards", "Par", "SI"])}
      ${N.map((n, i) => (n === 10 ? row(["Out", sum(W, 0, 9), 3000, 36, "", 2900, 37, ""]) : "") + row([`<a href="hole-${n}">${n}</a>`, W[i]!, W[i]! - 20, PAR[i]!, SI[i]!, R[i]!, LADIES[i]!, LSI[i]!])).join("")}${row(["Total", 6400, 6200, 72, "", 5900, 74, ""])}</table>`);
    expect(r.tees).toEqual(["White", "Yellow", "Red"]);
    expect(r.get("hole", "par")).toEqual(PAR);
    expect(r.get("hole_tee", "length", "White")).toEqual(W);
    expect(r.get("hole_tee", "stroke_index", "Yellow")).toEqual(SI);
    expect(r.get("hole_tee", "par", "Yellow")).toEqual([]);
    expect([r.get("hole_tee", "length", "Red"), r.get("hole_tee", "par", "Red"), r.get("hole_tee", "stroke_index", "Red")]).toEqual([R, LADIES, LSI]);
  });

  it("puts two halves together, side by side or one below the other", () => {
    const head = ["Hole", "White yds", "Par", "S.I."];
    const beside = read(`<table>${row([...head, ...head], "th")}${N.slice(0, 9).map((n, i) => row([n, W[i]!, PAR[i]!, SI[i]!, n + 9, W[i + 9]!, PAR[i + 9]!, SI[i + 9]!])).join("")}${row(["Out", sum(W, 0, 9), 36, "", "In", sum(W, 9), 36, ""])}</table>`);
    const half = (from: number, tee: string) => `<table>${row(["Hole", ...N.slice(from, from + 9), "Total"])}${row([tee, ...W.slice(from, from + 9), sum(W, from, from + 9)])}${row(["Par", ...PAR.slice(from, from + 9), 36])}${row(["Stroke Index", ...SI.slice(from, from + 9), ""])}</table>`;
    const below = read(`<p>All distances in yards</p>${half(0, "White")}<p>Back nine</p>${half(9, "White Tees")}`);
    const one = read(`<p>All distances in yards</p>${(half(0, "White") + half(9, "White Tees")).replace("</table><table>", "")}`);
    for (const r of [beside, below, one]) expect([r.get("hole", "par"), r.get("hole_tee", "length", "White"), r.get("hole_tee", "stroke_index", "White")]).toEqual([PAR, W, SI]);
  });

  it("copes with units in the cells, spelt-out holes, paragraphs, spans and missing end tags", () => {
    const r = read(`<table><tr><th rowspan=2>Hole<th colspan=2>Blue<th rowspan=2>Name<tr><th>Metres<th>Par${N.map((n, i) => `<tr><td><p>Hole ${n}</p><td><p>${W[i]}m</p><td><div>${PAR[i]}</div><td>The Fictional ${n}`).join("")}</table>`);
    expect(r.text).toContain("Hole | Metres | Par | Name");
    expect([r.tees, r.get("hole", "par"), r.get("hole_tee", "length", "Blue")]).toEqual([["Blue"], PAR, W]);
    expect(r.found.find((f) => f.field === "length")?.unit).toBe("metres");
    const st = read(`<table>${row(["", ...N.slice(0, 9).map((n) => `${n}${["st", "nd", "rd"][n - 1] ?? "th"}`)])}${row(["Yellow (yards)", ...W.slice(0, 9)])}${row(["Par", ...PAR.slice(0, 9)])}</table>`);
    expect(st.get("hole_tee", "length", "Yellow")).toEqual(W.slice(0, 9));
  });

  it("takes yards as read in Britain and the States, but not elsewhere or when the page talks in metres", () => {
    const card = `<table>${row(["Hole", "White Tees", "Par"])}${N.map((n, i) => row([n, W[i]!, PAR[i]!])).join("")}</table>`;
    expect([usualUnit("GB"), usualUnit("US"), usualUnit("IE"), usualUnit(null)]).toEqual(["yards", "yards", null, null]);
    expect(read(card, { usual_unit: "yards" }).get("hole_tee", "length", "White")).toEqual(W);
    expect(read(card).get("hole_tee", "length", "White")).toEqual([]);
    expect(read(card).get("hole", "par")).toEqual(PAR);
    expect(read(`<p>Water on the 18th, 200 metres out.</p>${card}`, { usual_unit: "yards" }).get("hole_tee", "length", "White")).toEqual([]);
  });

  it("keeps the first of two different courses, and reads ratings by tee", () => {
    const card = (p: number[]) => `<table>${row(["Hole", "White yds", "Par"])}${N.map((n, i) => row([n, W[i]!, p[i]!])).join("")}</table>`;
    const r = read(`<h1>Fictional Heath Golf Club</h1>${card(PAR)}<p>The other course</p>${card([...PAR].reverse())}<p>White Course - Course Rating 71.3, Slope Rating 128</p><p>Ladies: Red Course Rating 74.9, Slope Rating 130</p>`, { venue: "Fictional Heath Golf Club" });
    expect(r.get("hole", "par")).toEqual(PAR);
    expect([r.get("tee_set", "course_rating", "White"), r.get("tee_set", "slope_rating", "White"), r.tees]).toEqual([[71.3], [128], ["White"]]);
    expect(r.get("course", "name")).toEqual(["Fictional Heath Golf Club"]);
  });

  it("leaves tables that aren't scorecards alone", () => {
    expect(read(`<table>${row(["Month", "Mon", "Tue", "Wed"])}${row(["January", 30, 30, 35])}${row(["June", 45, 45, 55])}</table>`).found).toEqual([]);
    expect(read(`<table>${row(["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"])}${row([1, 2, 3, 4, 5, 6, 7])}${row([8, 9, 10, 11, 12, 13, 14])}</table>`).found).toEqual([]);
    expect(read(`<table>${row(["Pos", "Player", "Score", "Thru"])}${[1, 2, 3, 4, 5, 6, 7].map((n) => row([n, `Fictional Golfer ${n}`, 60 + n, 18])).join("")}</table>`).found).toEqual([]);
  });
});
