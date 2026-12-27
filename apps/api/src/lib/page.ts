/** Turning web pages and feeds into plain text and links. Everything here handles untrusted input. */
import { hoursInEnglish, NOT_COURSE_HOURS } from "../../../../agent/abroad.mjs";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', pound: "£", hellip: "...", szlig: "ß", aelig: "æ", AElig: "Æ", oslash: "ø", Oslash: "Ø", aring: "å", Aring: "Å", ccedil: "ç", Ccedil: "Ç", oelig: "œ", copy: "©", euro: "€", middot: "·", bull: "•", laquo: "«", raquo: "»" };
const ACCENTS: Record<string, string> = { acute: "\u0301", grave: "\u0300", circ: "\u0302", uml: "\u0308", tilde: "\u0303", caron: "\u030c" };
/** &uuml; and the rest of the accented letters, without listing every one. */
const accented = (e: string) => { const m = /^([a-z])(acute|grave|circ|uml|tilde|caron)$/i.exec(e); return m ? (m[1]! + ACCENTS[m[2]!.toLowerCase()]!).normalize("NFC") : null; };

export function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, e: string) => {
    if (e[0] !== "#") return ENTITIES[e] ?? accented(e) ?? ENTITIES[e.toLowerCase()] ?? m;
    const n = e[1]!.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
  });
}

const tidy = (s: string) => s.replace(/[ \t\u00a0\u200b]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{2,}/g, "\n").trim();
const line = (s: string) => tidy(s).replace(/\n/g, " ");

/** People's contact details aren't golf data. They go before anything reads or keeps the text. */
export const dropEmails = (s: string) => s.replace(/[\w.+-]{1,64}@[\w-]{1,63}(\.[\w-]{1,63})+/g, "[email removed]");

export interface PageContent {
  title: string | null;
  text: string;
  links: { url: string; text: string }[];
  /**
   * Found without a model. `booking_url` is where the page sends golfers to book a tee time, often on a booking company's site, so
   * it's kept apart from the links worth reading. The rest is what the club put in its page for search engines.
   */
  facts: { booking_url?: string; phone?: string; opening_hours?: string; english_name?: string };
}

const IN_ENGLISH = /(?<![\p{L}\d])((?:(?:[A-Z][\p{L}'’-]*|&|and|of|the) +){1,5}(?:Golf *(?:&|and) *Country *Club|Country *Club|Golf *(?:Club|Course|Links|Resort)))(?![\p{L}])/giu;
/**
 * What a club that writes in another alphabet calls itself in English, often in its title or copyright line. Only when the
 * page uses one such name and no other, because a list of sister courses has plenty.
 */
export function nameInEnglish(title: string, text: string): string | null {
  if ((text.match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}\p{sc=Cyrillic}\p{sc=Greek}\p{sc=Arabic}]/gu)?.length ?? 0) < 50) return null;
  const lines = [title, ...text.split("\n")], said = new Map<string, { name: string; n: number }>();
  for (const l of lines) for (const m of l.matchAll(IN_ENGLISH)) {
    const words = m[1]!.replace(/\s+/g, " ").replace(/^(copyright|welcome to|and|of|&|all rights reserved)\s+/i, "").split(" ");
    if (!words.every((w) => /^[A-Z&]|^(and|of|the)$/.test(w)) || words.length < 3) continue;
    const name = words.map((w) => (/^(and|of|the)$/i.test(w) ? w.toLowerCase() : w.length > 3 && w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w)).join(" ").replace(/^the /, "The ");
    const key = name.toLowerCase().replace(/^the /, "");
    said.set(key, { name, n: (said.get(key)?.n ?? 0) + (l === title || /©|copyright|\(c\)/i.test(l) ? 2 : 1) });
  }
  const only = [...said.values()];
  return only.length === 1 && only[0]!.n >= 2 ? only[0]!.name : null;
}

/** True for the same site, with or without www, and its subdomains. */
export function sameSite(a: string, b: string): boolean {
  const h = (u: string) => new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  const x = h(a), y = h(b);
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
}

const CARD = /score[-_\s]?card|yardage/i, DECOR = /logo|icon|banner|header|footer|sponsor|facebook|social|sprite|avatar|badge|award/i;
export const PICTURE = /\.(jpe?g|png|webp)$/i;

interface Handlers {
  text: (text: string, raw: boolean) => void;
  /** Return true to skip everything up to the matching closing tag. */
  tag: (name: string, closing: boolean, attrs: string) => boolean | void;
}

/** One forward pass over markup, never looking back, so no page can make it slow. */
function walk(src: string, on: Handlers): void {
  let i = 0;
  let gt = -1;
  const findGt = (from: number) => { if (gt < from) gt = src.indexOf(">", from); return gt; };
  while (i < src.length) {
    const lt = src.indexOf("<", i);
    if (lt < 0) return on.text(src.slice(i), false);
    if (lt > i) on.text(src.slice(i, lt), false);
    if (src.startsWith("<!--", lt)) {
      const end = src.indexOf("-->", lt + 4);
      if (end < 0) return;
      i = end + 3;
      continue;
    }
    if (src.startsWith("<![CDATA[", lt)) {
      const end = src.indexOf("]]>", lt + 9);
      if (end < 0) return;
      on.text(src.slice(lt + 9, end), true);
      i = end + 3;
      continue;
    }
    if (findGt(lt) < 0) return;
    const inner = src.slice(lt + 1, Math.min(gt, lt + 2000));
    const m = /^(\/?)([a-z][a-z0-9:]*)/i.exec(inner);
    if (!m) {
      // "<" on its own is text. "<!doctype" and "<?xml" are not.
      if (inner[0] === "!" || inner[0] === "?") i = gt + 1;
      else { on.text("<", true); i = lt + 1; }
      continue;
    }
    const name = m[2]!.toLowerCase();
    i = gt + 1;
    if (on.tag(name, m[1] === "/", inner.slice(m[0].length)) && !m[1]) {
      const close = new RegExp(`</${name}`, "gi");
      close.lastIndex = i;
      const end = close.exec(src);
      if (!end) return;
      i = end.index;
    }
  }
}

function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(attrs);
  return m ? decode(m[1] ?? m[2] ?? m[3] ?? "") : null;
}

const SKIP = new Set(["script", "style", "noscript", "svg", "template", "iframe"]);
/** A table cell up to this long is kept on one line. */
const CELL = 60;
const BREAKS = new Set(["p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6", "section", "dt", "dd"]);

const BOOK = /\btee[-\s]?(times?|off times?|bookings?|reservations?)\b|\b(book|reserve)\b.{0,20}\b(tee|golf|round|visitor|green ?fee)|^book (online|now)$/i;
const NOT_GOLF = /lesson|coach|table|restaurant|event|wedding|room|hotel|stay|simulator|society|venue hire|member|log ?in|competition|voucher|range|foot ?golf|mini ?golf|adventure/i;
/** Companies whose sites do nothing but take golf bookings. A plain "Book" is enough for these. */
const BOOKERS = /(^|\.)(brsgolf\.com|golfnow\.[a-z.]+|teeofftimes\.co\.uk|chronogolf\.[a-z.]+|teesnap\.net|foreupsoftware\.com|ezlinksgolf\.com|cps\.golf|quick18\.com|miclub\.com\.au|teeitup\.(com|golf)|nexxchange\.com)$/i;
/** An address that says it's for booking, in the languages we read. "La Reserve" is a course and "functions" is a wedding page. */
const SAYS_BOOK = /book|tee-?_?(?:time|sheet|off)|reserv(?:a|er\b|e-?(?:a|your|now|online)|ier)|buch(?:en|ung)|startzeit|prenota|bok(?:a|ning)|bestill|\bportal\b|elitelive|albaplay/i;
/** Somewhere a golfer can really book: not a front page, a login, a price list, a contact form, crazy golf or a shortened link. */
export function bookable(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  const at = u.pathname + u.search, front = /^\/?$/.test(u.pathname) && !u.search;
  const sure = /visitor-?_?booking|book-?_?a-?_?tee/i.test(u.pathname) && !/log-?in/i.test(at);
  return sure || (BOOKERS.test(u.hostname) || SAYS_BOOK.test(u.hostname + at)) && !(front && !(BOOKERS.test(u.hostname) && u.hostname.split(".").length > 2 && !u.hostname.startsWith("www."))) &&
    !/contact|green-?_?fees?\b|prices|information|how-?to-?book|log-?in|returnurl|crazy|adventure|mini-?golf|foot-?golf|restaurant|lesson|simulator|enquir|golf-?_?days?\b|societ|\bhelp\b|accommodation|functions?\b|wedding|members?_|\/members?\b/i.test(at) &&
    !/^(www\.)?(cutt\.ly|bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|rb\.gy|linktr\.ee|(www\.)?facebook\.com|instagram\.com)$/i.test(u.hostname);
}
function bookingLink(found: { url: string; text: string }[]): string | null {
  const score = (l: { url: string; text: string }) => { if (!bookable(l.url)) return 0; const known = BOOKERS.test(new URL(l.url).hostname); return NOT_GOLF.test(l.text) ? 0 : BOOK.test(l.text) ? (known ? 3 : 2) : known && /\bbook/i.test(l.text) ? 1 : 0; };
  const best = found.map((l) => ({ l, n: score(l) })).filter((x) => x.n).sort((a, b) => b.n - a.n)[0];
  if (!best) return null;
  const u = new URL(best.l.url);
  for (const k of [...u.searchParams.keys()]) if (/^utm_|^(fbclid|gclid|_ga|_gl|date|phpsessid|session|sid|token)$/i.test(k)) u.searchParams.delete(k);
  return u.username || u.password || u.href.length > 500 ? null : u.href;
}

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** Only what is plainly the golf club. A hotel's or restaurant's hours aren't the course's. */
const GOLF_TYPE = /^(GolfCourse|SportsActivityLocation|SportsClub)$/, ANY_CLUB = /^(LocalBusiness|Organization|EntertainmentBusiness|SportsOrganization)$/;
const typed = (o: Record<string, unknown>) => (Array.isArray(o["@type"]) ? o["@type"] : [o["@type"]]).map((t) => String(t).replace(/^.*[/#:]/, ""));

/** "Mon to Fri 08:00 to 18:00, Sat 07:00 to 19:00", from schema.org's openingHoursSpecification. Null when it isn't one plain week. */
function week(spec: unknown): string | null {
  const day: (string | undefined)[] = [];
  for (const s of (Array.isArray(spec) ? spec : [spec]) as Record<string, unknown>[]) {
    if (!s || typeof s !== "object") return null;
    // Winter hours, holidays and one-off closures don't say what a normal week is.
    if (s.validFrom || s.validThrough) continue;
    const t = [s.opens, s.closes].map((x) => /^([01]?\d|2[0-3]):([0-5]\d)/.exec(String(x ?? "")));
    if (!t[0] || !t[1] || t[0][0] === t[1][0]) continue;
    for (const d of Array.isArray(s.dayOfWeek) ? s.dayOfWeek : [s.dayOfWeek]) {
      const i = DAYS.findIndex((n) => String(d).replace(/^.*[/#]/, "").toLowerCase() === n.toLowerCase());
      // Two sets of hours for one day could be the shop and the course. We can't tell which.
      if (i < 0 || day[i]) return null;
      day[i] = `${t[0][1]!.padStart(2, "0")}:${t[0][2]} to ${t[1][1]!.padStart(2, "0")}:${t[1][2]}`;
    }
  }
  return asWeek(day);
}

/** Seven days, Monday first, with the same hours run together. */
function asWeek(day: (string | undefined)[]): string | null {
  const out: string[] = [];
  for (let i = 0; i < 7; i++) {
    if (!day[i]) continue;
    let j = i;
    while (j < 6 && day[j + 1] === day[i]) j++;
    out.push(`${DAYS[i]!.slice(0, 3)}${j > i ? ` to ${DAYS[j]!.slice(0, 3)}` : ""} ${day[i]}`);
    i = j;
  }
  const said = out.join(", ");
  return said && said.length <= 150 ? said : null;
}

const ONE_DAY = "(mon|tue|wed|thu|fri|sat|sun)[a-z]{0,6}\\.?", CLOCK = "(\\d{1,2})(?:[:.](\\d\\d))?\\s*(a\\.?m\\.?|p\\.?m\\.?)?|dusk|sunset|midnight|noon";
const DAY_ONLY = new RegExp(`^${ONE_DAY}(?:\\s*(-|to|until|&|and)\\s*${ONE_DAY})?\\s*[:|-]*$`, "i");
const DAY_ROW = new RegExp(`^${ONE_DAY}(?:\\s*(-|to|until|&|and)\\s*${ONE_DAY})?\\s*[:|,-]*\\s*(?:(closed)|(?:open |from )?(${CLOCK})\\s*(?:-|to|til|till|until|\\|)+\\s*(${CLOCK}))[\\s|.]*$`, "i");
/** 24-hour time, or null when "7" could be morning or evening. */
function clock(all: string, h?: string, m?: string, half?: string): string | null {
  if (/^(dusk|sunset|midnight|noon)$/i.test(all)) return { noon: "12:00", midnight: "24:00" }[all.toLowerCase()] ?? all.toLowerCase();
  let n = Number(h);
  if (!half && m === undefined) return null;
  if (half) { if (n < 1 || n > 12) return null; n = (n % 12) + (/^p/i.test(half) ? 12 : 0); }
  return n > 24 || Number(m ?? 0) > 59 ? null : `${String(n).padStart(2, "0")}:${m ?? "00"}`;
}
/**
 * A week of opening times written out a day at a time. Only a full seven days counts, and only when nothing
 * above it says it's the restaurant's. Two different weeks on a page means the one headed as the course's, or neither.
 */
export const weekOnPage = (text: string): string | null => weekIn(text) ?? weekIn(text.split("\n").map((l) => hoursInEnglish(l) ?? l).join("\n"), NOT_COURSE_HOURS);
function weekIn(text: string, not: RegExp | null = null): string | null {
  const lines = text.split("\n").map((l) => l.replace(/[\u2010-\u2015]/g, "-").trim()).filter(Boolean);
  const weeks: { said: string; golf: boolean }[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^mon/i.test(lines[i]!)) continue;
    const day: (string | undefined)[] = [];
    let j = i, good = true;
    while (j < lines.length && good && day.filter(Boolean).length < 7) {
      // Some pages put the day on one line and its hours on the next.
      const split = DAY_ONLY.test(lines[j]!) && j + 1 < lines.length, r = DAY_ROW.exec(split ? `${lines[j]} ${lines[j + 1]}` : lines[j]!);
      if (!r) break;
      const at = (d?: string) => DAYS.findIndex((n) => !!d && n.toLowerCase().startsWith(d.toLowerCase()));
      const a = at(r[1]), b = r[3] ? at(r[3]) : a, open = r[4] ? null : clock(r[5]!, r[6], r[7], r[8]), shut = r[4] ? null : clock(r[9]!, r[10], r[11], r[12]);
      const hours = r[4] ? "closed" : open && shut && open < shut ? `${open} to ${shut}` : null;
      if (!hours || b < a) { good = false; break; }
      for (let d = a; d <= b; d += /&|and/i.test(r[2] ?? "") ? Math.max(1, b - a) : 1) { if (day[d]) good = false; day[d] = hours; }
      j += split ? 2 : 1;
    }
    const said = good && [0, 1, 2, 3, 4, 5, 6].every((d) => day[d]) ? asWeek(day) : null;
    if (!said) continue;
    const above = lines.slice(Math.max(0, i - 4), i).filter((l) => l.length < 120).join(" ");
    if (!not?.test(above) && !/restaurant|\bbar\b|kitchen|food|dining|caf[eé]|bistro|brasserie|office|\bspa\b|\bgym\b|\bpool\b|simulator|range|christmas|holiday|winter|summer/i.test(above)) weeks.push({ said, golf: /course|golf|tee|shop/i.test(above) });
    i = j - 1;
  }
  const one = (w: typeof weeks) => (new Set(w.map((x) => x.said)).size === 1 ? w[0]!.said : null);
  return one(weeks) ?? one(weeks.filter((w) => w.golf));
}

/** The club's phone and opening hours, when its page gives them as data for search engines (JSON-LD). */
function marked(html: string): { phone?: string; opening_hours?: string } {
  const out: { phone?: string; opening_hours?: string } = {};
  let i = 0, seen = 0;
  const visit = (v: unknown, depth: number): void => {
    if (!v || typeof v !== "object" || depth > 5 || seen++ > 300) return;
    if (Array.isArray(v)) { for (const x of v) visit(x, depth + 1); return; }
    const o = v as Record<string, unknown>, types = typed(o), golf = types.some((t) => GOLF_TYPE.test(t)) || (types.some((t) => ANY_CLUB.test(t)) && /golf|links/i.test(String(o.name)));
    if (golf) {
      const phone = typeof o.telephone === "string" ? line(o.telephone.replace(/^tel:/i, "")) : "";
      if (!out.phone && /^[+()\d][\d\s().+-]{6,24}$/.test(phone)) out.phone = phone;
      const hours = o.openingHoursSpecification ? week(o.openingHoursSpecification) : null;
      if (!out.opening_hours && hours) out.opening_hours = hours;
    }
    for (const x of Object.values(o)) if (x && typeof x === "object") visit(x, depth + 1);
  };
  for (let n = 0; n < 8; n++) {
    const at = html.indexOf("application/ld+json", i);
    if (at < 0) break;
    const from = html.indexOf(">", at), to = html.indexOf("</script", at);
    i = at + 19;
    if (from < 0 || to < from || to - from > 100_000 || !/^<script\b/i.test(html.slice(html.lastIndexOf("<", at), at))) continue;
    i = to;
    try { visit(JSON.parse(html.slice(from + 1, to)), 0); } catch { /* not data we can read */ }
  }
  return out;
}

export function readHtml(html: string, base: string, maxText = 40_000): PageContent {
  const links = new Map<string, string>(), pictures = new Map<string, string>();
  /** Numbers the page lets you ring with a tap. When there's only one, it's the club's. */
  const phones = new Map<string, string>();
  const out: string[] = [];
  let title = "";
  let inTitle = false;
  let link: string | null = null;
  const all: { url: string; text: string }[] = [];
  let here: { url: string; text: string } | null = null;
  // Where the cell being read starts, and cells that carry on into the rows below. A cell that spans is repeated, so every row lines up.
  type Row = { col: number; from: number | null; wide: number; tall: number } | null;
  let row = null as Row;
  let below = new Map<number, { text: string; left: number }>();
  const outer: { row: Row; below: typeof below }[] = [];
  const carried = () => { for (let b; row && (b = below.get(row.col)) && b.left > 0; row.col++) { b.left--; out.push(b.text, " | "); } };
  const span = (attrs: string, name: string) => Math.min(20, Math.max(1, Number.parseInt(attr(attrs, name) ?? "1", 10) || 1));
  const endCell = () => {
    if (!row || row.from === null) return;
    const said = line(out.slice(row.from).join("")), short = said.length <= CELL;
    // A long cell is layout, not a figure, so its own line breaks stay.
    if (short) { out.length = row.from; out.push(said); }
    out.push(" | ");
    for (let i = 0; i < row.wide; i++, row.col++) {
      if (i && short) out.push(said, " | ");
      if (short && row.tall > 1) below.set(row.col, { text: said, left: row.tall - 1 });
    }
    row.from = null;
    carried();
  };
  walk(html, {
    text(t, raw) {
      const s = raw ? t : decode(t);
      if (inTitle) { if (title.length < 500) title += s; return; }
      out.push(s.replace(/\s+/g, " "));
      if (here && here.text.length < 80) here.text += s;
      if (link !== null && links.get(link)!.length < 80) links.set(link, links.get(link)! + s);
    },
    tag(name, closing, attrs) {
      if (SKIP.has(name)) return true;
      if (name === "title") inTitle = !closing;
      else if (name === "a") {
        link = null; here = null;
        const href = closing || all.length >= 300 ? null : attr(attrs, "href");
        if (href) {
          try {
            const u = new URL(href, base);
            u.hash = "";
            if (u.protocol === "tel:") { const n = line(decodeURIComponent(u.pathname)); if (/^[+()\d][\d\s().+-]{6,24}$/.test(n)) phones.set(n.replace(/\D/g, "").slice(-9), n); }
            if (u.protocol === "https:") all.push((here = { url: u.href, text: "" }));
            if (links.size < 60 && u.protocol === "https:" && sameSite(u.href, base) && u.href !== base && !/\.(gif|svg|css|js|zip|mp4|ics)$/i.test(u.pathname) && (!PICTURE.test(u.pathname) || CARD.test(u.pathname))) {
              link = u.href;
              if (!links.has(link)) links.set(link, "");
            }
          } catch { /* not a link we can use */ }
        }
      } else if (name === "img") {
        // Many clubs publish their card as a picture. One is worth a look when it's called a scorecard, or sits on the scorecard page.
        const src = attr(attrs, "data-src") ?? attr(attrs, "src"), alt = decode(attr(attrs, "alt") ?? "");
        try {
          const u = new URL(src!, base), named = `${u.pathname} ${alt}`;
          if (pictures.size < 4 && u.protocol === "https:" && PICTURE.test(u.pathname) && sameSite(u.href, base) && !DECOR.test(named) && (CARD.test(named) || CARD.test(new URL(base).pathname))) pictures.set(u.href, alt || "Scorecard picture");
        } catch { /* not a picture we can use */ }
        out.push(" ");
      } else if (name === "table") {
        if (!closing) { outer.push({ row, below }); row = null; below = new Map(); } else { endCell(); const o = outer.pop(); row = o?.row ?? null; below = o?.below ?? new Map(); out.push("\n"); }
      } else if (name === "tr") {
        endCell();
        if (closing) { row = null; out.push("\n"); } else { if (row) out.push("\n"); row = { col: 0, from: null, wide: 1, tall: 1 }; carried(); }
      } else if (name === "td" || name === "th") {
        // Closing tags for cells are optional, so the next cell ends this one.
        endCell();
        if (!closing) { row ??= { col: 0, from: null, wide: 1, tall: 1 }; row.from = out.length; row.wide = span(attrs, "colspan"); row.tall = span(attrs, "rowspan"); }
      } else if (name === "br" || (closing && BREAKS.has(name))) out.push("\n");
      else out.push(" ");
    },
  });
  const text = dropEmails(tidy(out.join(""))).slice(0, maxText);
  const hours = weekOnPage(text);
  const english = nameInEnglish(line(title), text);
  const booking = bookingLink(all.map((l) => ({ url: l.url, text: line(l.text) })));
  return {
    title: title.trim() ? line(title).slice(0, 200) : null,
    text,
    links: [...links, ...pictures].map(([url, t]) => ({ url, text: line(t).slice(0, 80) })),
    facts: { ...(booking && { booking_url: booking }), ...(phones.size === 1 && { phone: [...phones.values()][0] }), ...(hours && { opening_hours: hours }), ...(english && { english_name: english }), ...marked(html) },
  };
}

export interface FeedItem {
  url: string;
  title: string | null;
}

/** RSS 2.0, RSS 1.0 and Atom. Returns null when it isn't a feed. */
export function readFeed(xml: string, base: string): FeedItem[] | null {
  if (!/<(rss|feed|rdf:RDF)\b/i.test(xml.slice(0, 2000))) return null;
  const out = new Map<string, FeedItem>();
  let item: { title: string; link: string } | null = null;
  let inside: "title" | "link" | null = null;
  walk(xml, {
    text(t, raw) {
      if (item && inside && item[inside].length < 2000) item[inside] += (raw ? t : decode(t)).slice(0, 2000);
    },
    tag(name, closing, attrs) {
      if (name === "item" || name === "entry") {
        if (!closing) item = { title: "", link: "" };
        else if (item && out.size < 50) {
          try {
            const u = new URL(item.link.trim(), base);
            u.hash = "";
            // Titles often hold escaped HTML, so strip tags once more.
            const t = line(decode(item.title.slice(0, 500).replace(/<[^>]*>/g, " ")));
            if (item.link.trim() && u.protocol === "https:") out.set(u.href, { url: u.href, title: t ? dropEmails(t).slice(0, 200) : null });
          } catch { /* skip an entry without a usable link */ }
        }
        if (closing) item = null;
        inside = null;
      } else if (name === "title" || name === "link") {
        inside = closing || attrs.endsWith("/") ? null : name;
        const href = name === "link" && !closing ? attr(attrs, "href") : null;
        if (href && item && !item.link && (attr(attrs, "rel") ?? "alternate") === "alternate") item.link = href;
      }
    },
  });
  return [...out.values()];
}

/** RFC 9309: the group for our name, or *, and the longest matching rule wins. */
export function robotsAllows(robots: string, url: string, agent = "golf-data-hub"): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  let open = false;
  for (const line of robots.split(/\r?\n/)) {
    const m = /^\s*(user-agent|allow|disallow)\s*:\s*([^#]*)/i.exec(line);
    if (!m) continue;
    const value = m[2]!.trim();
    if (m[1]!.toLowerCase() === "user-agent") {
      if (!open) groups.push({ agents: [], rules: [] });
      groups[groups.length - 1]!.agents.push(value.toLowerCase());
      open = true;
    } else {
      open = false;
      if (value && groups.length) groups[groups.length - 1]!.rules.push({ allow: m[1]!.toLowerCase() === "allow", path: value });
    }
  }
  const mine = groups.filter((g) => g.agents.includes(agent));
  const rules = (mine.length ? mine : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
  const u = new URL(url);
  const path = u.pathname + u.search;
  let best = { len: -1, allow: true };
  for (const r of rules) {
    if (!matches(r.path, path)) continue;
    if (r.path.length > best.len || (r.path.length === best.len && r.allow)) best = { len: r.path.length, allow: r.allow };
  }
  return best.allow;
}

/** Wildcard match without a regular expression, so a hostile robots.txt can't stall us. */
function matches(rule: string, path: string): boolean {
  const end = rule.endsWith("$");
  const parts = (end ? rule.slice(0, -1) : rule).split("*");
  if (!path.startsWith(parts[0]!)) return false;
  let at = parts[0]!.length;
  for (let i = 1; i < parts.length; i++) {
    const last = i === parts.length - 1;
    const found = last && end ? (path.length - parts[i]!.length >= at && path.endsWith(parts[i]!) ? path.length - parts[i]!.length : -1) : path.indexOf(parts[i]!, at);
    if (found < 0) return false;
    at = found + parts[i]!.length;
  }
  return !end || at === path.length;
}
