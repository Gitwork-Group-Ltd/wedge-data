/**
 * Stops a language model making golf data up. Every value has to come with the words it was
 * read from. Those words must be on the page, and the value must be in those words.
 */
import { FIELDS } from "@hub/schema";

export interface Finding {
  type: "venue" | "course" | "tee_set" | "hole" | "hole_tee";
  tee?: string;
  hole?: number;
  field: string;
  value: string | number;
  unit?: string | null;
  quote: string;
  /** When holes run along the top of a scorecard: the row of hole numbers. */
  header?: string;
}

const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2015]/g, "-").replace(/[\s|]+/g, " ").trim();
const numbers = (s: string) => (s.replace(/(\d),(?=\d{3}\b)/g, "$1").match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

const WORDS: Record<string, string[]> = { men: ["men", "gents", "male"], women: ["women", "ladies", "lady", "female"], mixed: ["mixed", "unisex"], open: ["open"], closed: ["closed"] };
const PLACES: Record<string, string[]> = { GB: ["united kingdom", "uk", "great britain", "england", "scotland", "wales", "northern ireland"], US: ["united states", "usa", "u.s."], AE: ["uae"] };
const hasWord = (text: string, word: string) => new RegExp(`(^|[^a-z])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z])`).test(text);

const unitError = (f: Finding, kind: string, page: string, usual: string | null) =>
  kind === "length" && !(usual && f.unit === usual) && !(f.unit === "metres" ? /\b(metres?|meters?|mtrs?|m)\b/i : /\b(yards?|yds?|yardage)\b/i).test(page) ? `The page doesn't say the length is in ${f.unit}` : null;

/**
 * Scorecards in some countries are always in yards, and in others always in metres, and most don't bother to say so.
 * Where both are used, such as Ireland, Spain and Portugal, a page that doesn't give its unit has no lengths we can use.
 */
const YARDS = new Set(["GB", "US", "CA", "JP"]), METRES = new Set(["AT", "AU", "BE", "CH", "CZ", "DE", "DK", "FI", "FR", "IT", "NL", "NO", "SE"]);
export const usualUnit = (country: string | null | undefined) => (!country ? null : YARDS.has(country) ? "yards" : METRES.has(country) ? "metres" : null);

/** Returns why a finding can't be trusted, or null when it checks out. */
export function checkEvidence(f: Finding, pageText: string, usual: string | null = null): string | null {
  if (typeof f.quote !== "string" || f.quote.trim().length < 1) return "No quote given";
  if (f.quote.length > 300) return "The quote is over 300 characters";
  const quote = norm(f.quote);
  if (!quote || !norm(pageText).includes(quote)) return "The quote isn't on the page";
  const def = FIELDS[f.type]?.[f.field];
  if (!def) return `Unknown field ${f.type}.${f.field}`;

  if (typeof f.value === "number") {
    if (f.header !== undefined) {
      if (f.type !== "hole" && f.type !== "hole_tee") return "Only hole values can use a header row";
      if (typeof f.header !== "string" || f.header.length > 300 || !norm(f.header) || !norm(pageText).includes(norm(f.header))) return "The header row isn't on the page";
      const top = f.header.split("|").map(norm), row = f.quote.split("|").map(norm);
      const at = top.findIndex((t) => t === String(f.hole) || (/^(hole\s*)?(no\.?\s*)?#?\d{1,2}(st|nd|rd|th)?\.?$/.test(t) && numbers(t)[0] === f.hole));
      if (at < 0 || top.length !== row.length) return "The rows don't line up";
      const cell = numbers(row[at]!);
      if (cell.length !== 1 || cell[0] !== f.value) return "The value isn't under that hole";
      return unitError(f, def.kind, pageText, usual);
    }
    const found = numbers(quote);
    if (!found.includes(f.value)) return "The value isn't in the quote";
    // A hole's row has to name the hole, or a number could be lifted from any other row.
    if (f.type === "hole" || f.type === "hole_tee") {
      const at = found.indexOf(Number(f.hole));
      if (at < 0) return "The quote doesn't show which hole it is";
      if (!found.some((n, i) => i !== at && n === f.value)) return "The value isn't in the quote";
    }
    return unitError(f, def.kind, pageText, usual);
  }
  const value = String(f.value);
  if (def.kind === "country") {
    let name = "";
    try { name = new Intl.DisplayNames(["en"], { type: "region" }).of(value)?.toLowerCase() ?? ""; } catch { /* not a region code; the field check reports it */ }
    return [name, ...(PLACES[value] ?? [])].some((w) => w && hasWord(quote, w)) ? null : "The quote doesn't name that country";
  }
  if (def.kind === "enum") return (WORDS[value] ?? [value]).some((w) => hasWord(quote, w)) ? null : "The value isn't in the quote";
  if (def.kind === "url") {
    try { return quote.includes(new URL(value).hostname.replace(/^www\./, "").toLowerCase()) ? null : "The value isn't in the quote"; } catch { return "Not a web address"; }
  }
  return quote.includes(norm(value)) ? null : "The value isn't in the quote";
}
