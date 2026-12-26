/**
 * Decides whether two records are the same golf venue, from name, place and scorecard.
 * It only ever suggests: "same" is safe to link by machine, "maybe" goes to a person.
 */

/** Letters that don't break down into a plain letter and an accent. */
const PLAIN: Record<string, string> = { ø: "o", æ: "ae", œ: "oe", ß: "ss", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" };

/** Lower case, no accents, no punctuation. Keeps other alphabets, so a Japanese or Thai name isn't left empty. */
export function normaliseName(name: string): string {
  return name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[øæœßłđðþı]/g, (c) => PLAIN[c]!).replace(/&/g, " and ").replace(/['’]/g, "").replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
}

/** Words that say "golf venue" rather than which one, in the languages we hold venues in. */
const GENERIC = new Set("the a at and of golf gold golfing club clubs course courses gc cc g c country links resort hotel spa centre center complex municipal public ltd limited academy range driving hole holes 9 18 27 36 pitch putt par 3 society golfclub golfclubs golfcourse golfklub golfklubb gk golfbaan golfpark golfplatz golfanlage golfbana golfkentta ev de la le les du des del campo real parcours und".split(" "));
/** The same for languages written without spaces, once accents are off. */
const CJK = new RegExp(["ゴルフ場", "ゴルフ", "カントリー", "倶楽部", "クラブ", "リンクス", "コース", "高爾夫", "高尔夫", "俱樂部", "俱乐部", "鄉村", "乡村", "球場", "球场", "골프장", "골프", "컨트리", "클럽"].map((w) => w.normalize("NFKD").replace(/\p{M}/gu, "")).join("|"), "g");
const SAME: Record<string, string> = { saint: "st", mount: "mt", royale: "royal" };

/** The words that tell one venue from another. Falls back to every word when all are generic, as in "The Golf Club". */
export function keyWords(name: string): string[] {
  const all = normaliseName(name).split(" ").filter(Boolean).map((w) => SAME[w] ?? w);
  const key = all.flatMap((w) => (/[^\x00-\x7f]/.test(w) ? w.replace(CJK, " ").split(" ").filter(Boolean) : [w])).filter((w) => !GENERIC.has(w));
  return key.length ? key : all;
}

function pairs(s: string): string[] {
  const t = ` ${s} `;
  return Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2));
}

/** 0 to 1. Shared letter pairs, so small typing mistakes still score well. */
export function similarity(a: string, b: string): number {
  if (a === b) return a ? 1 : 0;
  const x = pairs(a);
  const y = pairs(b);
  if (x.length < 2 || y.length < 2) return 0;
  const left = new Map<string, number>();
  for (const p of y) left.set(p, (left.get(p) ?? 0) + 1);
  let hit = 0;
  for (const p of x) {
    const n = left.get(p) ?? 0;
    if (n > 0) { hit++; left.set(p, n - 1); }
  }
  return (2 * hit) / (x.length + y.length);
}

/** Name likeness on the words that matter, whatever order they come in. */
export function nameScore(a: string, b: string): number {
  const x = keyWords(a);
  const y = keyWords(b);
  const whole = similarity(x.join(" "), y.join(" "));
  const sorted = similarity([...x].sort().join(" "), [...y].sort().join(" "));
  const joined = x.length && x.join("") === y.join("") ? 1 : 0;
  // "Cranham" and "Cranham Upminster": every key word of the shorter name is in the longer one.
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  const inside = s.join("").length >= 5 && s.every((w) => l.some((v) => similarity(w, v) >= 0.85)) ? 0.85 : 0;
  return Math.max(whole, sorted, joined, inside);
}

export function distanceM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface Place {
  name: string | null;
  /** The name in English, when the name is in another alphabet. */
  english?: string | null;
  lat: number;
  lon: number;
  /** Hole lengths in yards, in order, when a scorecard is known. */
  lengths?: (number | null)[];
}

export interface Match {
  verdict: "same" | "maybe" | "different";
  score: number;
  reasons: string[];
}

/** Two cards agree when most holes are within 25 yards. Null when there are too few holes to tell. */
export function cardsAgree(a: (number | null)[], b: (number | null)[], within = 25): boolean | null {
  const both = a.flatMap((x, i) => (x != null && b[i] != null ? [Math.abs(x - b[i]!)] : []));
  if (both.length < 6) return null;
  return both.filter((d) => d <= within).length / both.length >= 0.8;
}

export function matchPlaces(a: Place, b: Place): Match {
  const metres = distanceM(a, b);
  if (metres > 3000) return { verdict: "different", score: 0, reasons: [`${Math.round(metres)} m apart`] };
  // "Okazaki Country Club" on one list is 岡崎カントリー倶楽部 on another, so the closest pair of names speaks for both.
  const called = (p: Place) => [p.name, p.english].filter((n): n is string => !!n);
  const both = called(a).flatMap((x) => called(b).map((y) => ({ x, y, score: nameScore(x, y) }))).sort((p, q) => q.score - p.score)[0];
  const name = both?.score ?? null;
  const card = a.lengths && b.lengths ? cardsAgree(a.lengths, b.lengths) : null;
  const reasons = [`${Math.round(metres)} m apart`];
  if (name !== null) reasons.push(`names ${Math.round(name * 100)}% alike`);
  if (card !== null) reasons.push(card ? "hole lengths agree" : "hole lengths differ");
  const near = Math.max(0, 1 - metres / 3000);
  const score = Math.round((name === null ? near * 0.6 : name * 0.65 + near * 0.35) * 100) / 100;
  let verdict: Match["verdict"] = "different";
  if (name !== null && name >= 0.8 && metres <= 1500) verdict = "same";
  // One list pins the gate and another the far green. A name that matches exactly, and says which place it is, still counts.
  else if (both && keyWords(both.x).join(" ") === keyWords(both.y).join(" ") && keyWords(both.x).join("") !== normaliseName(both.x).replace(/ /g, "")) verdict = "same";
  else if ((name !== null && name >= 0.55) || metres <= 400 || (name === null && metres <= 800)) verdict = "maybe";
  // A scorecard outranks the name: two courses at one venue share a name and a place.
  if (card === false && verdict === "same") verdict = "maybe";
  if (card === true && metres <= 1500) verdict = "same";
  return { verdict, score, reasons };
}
