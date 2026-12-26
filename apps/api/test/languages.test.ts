/** Club websites in other languages, read without a model. Every club, person and number here is made up. */
import { describe, expect, it } from "vitest";
import { standsAbroad } from "../../../agent/abroad.mjs";
import { plainFacts, readCard, usefulLinks } from "../../../agent/read.mjs";
import { decode, readHtml, weekOnPage } from "../src/lib/page.js";
import { usualUnit } from "../src/services/evidence.js";
import { decoderFor } from "../src/services/fetcher.js";
import { stands } from "../src/services/recheck.js";

const facts = (t: string) => Object.fromEntries(plainFacts(t, ["designer", "holes_total", "opened_year"]).map((f) => [f.field, f.value]));

describe("club websites in other languages", () => {
  it.each([
    ["French", "Le golf de Nulleparte est un parcours de 18 trous dessiné par Marcel Inventé et ouvert en 1991.", { holes_total: 18, opened_year: 1991, designer: "Marcel Inventé" }],
    ["German", "Unser 18-Loch-Meisterschaftsplatz wurde von Kurt Musterhaus entworfen. Der Golfclub wurde 1985 gegründet.", { holes_total: 18, opened_year: 1985, designer: "Kurt Musterhaus" }],
    ["Spanish", "Campo de golf de 18 hoyos diseñado por Severo Imaginario. Fundado en 1967", { holes_total: 18, opened_year: 1967, designer: "Severo Imaginario" }],
    ["Italian", "Campo da 9 buche disegnato da Giovanni Inventato, inaugurato nel 1989", { holes_total: 9, opened_year: 1989, designer: "Giovanni Inventato" }],
    ["Swedish", "Vår 18-hålsbana är ritad av Peter Påhittad. Klubben grundades 1966.", { holes_total: 18, opened_year: 1966, designer: "Peter Påhittad" }],
    ["Danish", "Banen er tegnet af Frederik Opdigtet, en 18-hullers bane. Klubben er stiftet i 1970", { holes_total: 18, opened_year: 1970, designer: "Frederik Opdigtet" }],
    ["Dutch", "De 18-holes golfbaan is ontworpen door Frank Verzonnen en geopend in 1971", { holes_total: 18, opened_year: 1971, designer: "Frank Verzonnen" }],
    ["Japanese", "開場 1965年10月 | 18ホール パー72\nコース設計者 架空太郎", { holes_total: 18, opened_year: 1965, designer: "架空太郎" }],
  ])("reads %s", (_l, text, want) => { expect(facts(text)).toEqual(want); });

  it.each(["Deux parcours de 18 trous", "Le site a été dessiné par Agence Web Media", "コース設計 株式会社架空設計", "Le club-house a été ouvert en 1995", "Das Restaurant wurde 1999 eröffnet", "18 trous 45 €", "Parcours de 18 trous et parcours compact de 9 trous"])("takes nothing from %s", (t) => { expect(facts(t)).toEqual({}); });

  it("holds what it read to the same words afterwards", () => {
    expect(standsAbroad("opened_year", 1985, "Der Golfclub wurde 1985 gegründet")).toBe(true);
    expect(stands("holes_total", 18, "un parcours de 18 trous")).toBe(true);
    expect(stands("holes_total", 18, "18 trous 45 €")).toBe(false);
    expect(stands("designer", "Marcel Inventé", "un parcours dessiné par Marcel Inventé")).toBe(true);
  });

  it("puts a week of hours into one form", () => {
    for (const t of ["Tous les jours de 8h à 19h30", "Täglich von 8 Uhr bis 19:30 Uhr", "Todos los días de 8:00 a 19:30", "Tutti i giorni dalle 8.00 alle 19.30", "Alla dagar 08.00-19.30", "Du lundi au dimanche de 8h00 à 19h30"]) expect(weekOnPage(`Golf\n${t}`), t).toBe("Mon to Sun 08:00 to 19:30");
    expect(weekOnPage("Öffnungszeiten Golfplatz\nMo - Fr 9:00 - 17:00 Uhr\nSa - So 8:00 - 18:00 Uhr")).toBe("Mon to Fri 09:00 to 17:00, Sat to Sun 08:00 to 18:00");
    expect(weekOnPage("Accueil\nLundi : fermé\nMardi au dimanche : 8h30 - 18h")).toBe("Mon closed, Tue to Sun 08:30 to 18:00");
  });
  it("leaves the kitchen's, the office's and one season's hours alone", () => {
    for (const t of ["Gastronomie\nTäglich von 11 Uhr bis 22 Uhr", "Sekretariat\nMontag - Sonntag 9:00 - 17:00 Uhr", "Horaires d'hiver tous les jours 9h - 17h", "Lundi 9h - 17h"]) expect(weekOnPage(t), t).toBeNull();
  });

  it("copies a scorecard with other languages' labels, in the unit that country always uses", () => {
    const row = (l: string, f: (h: number) => number) => `| ${l} | ${Array.from({ length: 9 }, (_, i) => f(i + 1)).join(" | ")} |`;
    const text = [row("Loch", (h) => h), row("Par", (h) => (h % 3 ? 4 : 3)), row("Hcp", (h) => h * 2 - 1), row("Gelb", (h) => 300 + h * 7), row("Rot", (h) => 250 + h * 5)].join("\n");
    const got = readCard(text, { venue: "Golfclub Musterhausen", usual_unit: usualUnit("DE") }) as { type: string; field: string; hole?: number; value: unknown; tee?: string; unit?: string }[];
    expect(got.filter((f) => f.field === "length" && f.hole === 4)).toMatchObject([{ tee: "Gelb", value: 328, unit: "metres" }, { tee: "Rot", value: 270, unit: "metres" }]);
    expect(got.filter((f) => f.field === "par")).toHaveLength(9);
    expect(readCard(`${text}\nAlle Angaben in yards`, { venue: "x", usual_unit: "metres" }).filter((f) => f.field === "length" && f.unit === "metres")).toEqual([]);
    expect([usualUnit("IE"), usualUnit("ES"), usualUnit("JP"), usualUnit(null)]).toEqual([null, null, "yards", null]);
  });

  it("finds the scorecard page", () => {
    const l = (text: string) => ({ text, url: "https://club.example.test/p" });
    expect(usefulLinks([l("Actualités"), l("Carte de score"), l("Histoire du club")], ["opened_year"]).map((x) => x.text)).toEqual(["Carte de score", "Histoire du club"]);
  });

  it("reads accents and older kinds of text", () => {
    expect(decode("&Ouml;ffnungszeiten &uuml;ber Stra&szlig;e &eacute;t&eacute; &Aring;l")).toBe("Öffnungszeiten über Straße été Ål");
    const sjis = Uint8Array.from([...Buffer.from('<meta charset="Shift_JIS"><p>'), 0x83, 0x53, 0x83, 0x8b, 0x83, 0x74]);
    expect(decoderFor("text/html", sjis).decode(sjis)).toContain("ゴルフ");
    expect(decoderFor("text/html; charset=iso-8859-1", sjis).encoding).toBe("windows-1252");
    expect(decoderFor("text/html; charset=nonsense", sjis).encoding).toBe("utf-8");
    expect(readHtml("<title>Golfplatz</title><p>Sch&ouml;n</p>", "https://a.example.test/").text).toContain("Schön");
  });
});
