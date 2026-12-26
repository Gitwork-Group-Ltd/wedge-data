/**
 * Turns Overture golf places into a file the hub's Upload button takes.
 *   npx tsx scripts/venues-file.mjs places.jsonl out.json "UK and Ireland" 2026-12-16
 * Anything that doesn't look like somewhere to play golf is left out, and counted.
 * Rows with a "kind" were found by name under another heading, such as a club filed as a social club. They have to pass more.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { distanceM, matchPlaces, nameScore, normaliseName } from "@hub/matching";

const NOT_A_VENUE = /\b(travel|tours?|holidays?|union|society|societies|trolleys?|repairs?|shop|store|superstore|lessons?|coach(ing)?|tuition|pga|professional|simulators?|indoor|crazy|mini|miniature|adventure|(?<!winged )foot ?golf|disc golf|frisbee|equipment|clothing|apparel|fitting|studio|magazine|swing|company|wedding|supplies|services?|consult\w*|construction|design|architects?|buggies|buggy|carts?|museum|american golf|association|charity|podcast|insurance|recruitment|car park|bus stop|junction|cottages?|caravans?)\b/i;
/** Fine as part of a course's name, but not on their own: "Toft Golf Course and Driving Range" is a course. */
const ONLY_PRACTICE = /\b(driving range|academy|events?)\b/i;
/** A golf website is enough when the name is at least a place, not a person. */
const PLACE = /\b(park|club|course|resort|hotel|castle|hall|manor|heath|downs|common|hill)\b/i;
const COURSE = /golf (course|club|links|centre|resort)/i;
const GOLF = /golf|\blinks\b|\bg\.?c\.?\b|pitch\s*(and|&|n|'n')\s*putt|\bpar ?3\b|country club|ゴルフ|カントリー|倶楽部|골프|컨트리|[가-힣] ?CC\b|[぀-ヿ一-鿿]CC\b|高爾夫|高尔夫|กอล์ฟ|гольф|جولف/i;
/** The same as NOT_A_VENUE and ONLY_PRACTICE in the languages that need it: ranges, screen golf, shops, schools, mini golf. */
const NOT_A_VENUE_LOCAL = /練習場|スクール|スタジオ|ショップ|センター|ガーデン|レンジ|インドア|パーク|パター|工房|プラザ|パートナー|ゴルフ5|ゴルフ[５5]|アカデミー|シミュ|レッスン|ドーム|管理事務所|스크린|연습장|아카데미|골프존|존파크|스튜디오|레슨|골프랜드|지점|練習|练习|室內|教學|ฝึกซ้อม|สนามไดร์ฟ|\b(minigolf\w*|mini-golf|adventure\w*|äventyrsgolf|discgolf\w*|fu(ß|ss)ballgolf|swingolf|golfstudio|golfshop|golfschule|golfakademie|golfsim\w*|x-golf|gmbh|assoc|practice cent(er|re)|your golf|golf ?51|screen ?golf|golfzon|friends screen|virtual|topgolf|top golf|drive shack|puttshack|club champion|pga tour superstore|golf galaxy|golf town|simulat\w*|promotions|verkehrswacht|e-?golf)\b/i;
const SOCIAL = /(^|\.)(facebook|instagram|twitter|x|youtube|tiktok|linkedin|linktr|google|goo|booking|tripadvisor)\.[a-z.]+$/i;
const names = (cc, list) => Object.fromEntries(list.split("|").map((x) => { const [k, v] = x.split("="); return [`${cc}-${k}`, v]; }));
/** Region codes we can name. Any other code is left out, not guessed. */
const REGION = {
  ...names("GB", "ENG=England|SCT=Scotland|WLS=Wales|NIR=Northern Ireland"),
  ...names("AU", "NSW=New South Wales|VIC=Victoria|QLD=Queensland|SA=South Australia|WA=Western Australia|TAS=Tasmania|NT=Northern Territory|ACT=Australian Capital Territory"),
  ...names("CA", "ON=Ontario|QC=Quebec|BC=British Columbia|AB=Alberta|MB=Manitoba|SK=Saskatchewan|NS=Nova Scotia|NB=New Brunswick|NL=Newfoundland and Labrador|PE=Prince Edward Island|YT=Yukon|NT=Northwest Territories|NU=Nunavut"),
  ...names("ZA", "GP=Gauteng|WC=Western Cape|KZN=KwaZulu-Natal|EC=Eastern Cape|FS=Free State|MP=Mpumalanga|LP=Limpopo|NW=North West|NC=Northern Cape"),
  ...names("US", "AL=Alabama|AK=Alaska|AZ=Arizona|AR=Arkansas|CA=California|CO=Colorado|CT=Connecticut|DE=Delaware|DC=District of Columbia|FL=Florida|GA=Georgia|HI=Hawaii|ID=Idaho|IL=Illinois|IN=Indiana|IA=Iowa|KS=Kansas|KY=Kentucky|LA=Louisiana|ME=Maine|MD=Maryland|MA=Massachusetts|MI=Michigan|MN=Minnesota|MS=Mississippi|MO=Missouri|MT=Montana|NE=Nebraska|NV=Nevada|NH=New Hampshire|NJ=New Jersey|NM=New Mexico|NY=New York|NC=North Carolina|ND=North Dakota|OH=Ohio|OK=Oklahoma|OR=Oregon|PA=Pennsylvania|RI=Rhode Island|SC=South Carolina|SD=South Dakota|TN=Tennessee|TX=Texas|UT=Utah|VT=Vermont|VA=Virginia|WA=Washington|WV=West Virginia|WI=Wisconsin|WY=Wyoming"),
};
/** How mobile numbers start, by country. In the US and Canada they look like any other number. */
const MOBILE = { GB: /^(\+?447|07)/, IE: /^(\+?3538|08)/, AU: /^(\+?614|04)/, NZ: /^(\+?642|02)/, ZA: /^(\+?27[678]|0[678])/,
  FR: /^(\+?33[67]|0[67])/, DE: /^(\+?491[567]|01[567])/, ES: /^(\+?34[67]|[67])/, PT: /^(\+?3519|9)/, IT: /^(\+?393|3)/, NL: /^(\+?316|06)/, BE: /^(\+?324|04)/, CH: /^(\+?417|07)/, AT: /^(\+?436|06)/, SE: /^(\+?467|07)/, FI: /^(\+?358(4|50)|04|050)/, NO: /^(\+?47)?[49]\d{7}$/, PL: /^(\+?48)?[4-8]\d{8}$/, CZ: /^(\+?420)?[67]\d{8}$/, TR: /^(\+?905|05)/, AE: /^(\+?9715|05)/, JP: /^(\+?81[789]0|0[789]0)/, KR: /^(\+?8210|010)/, TH: /^(\+?66[689]|0[689])/, MY: /^(\+?601|01)/, ID: /^(\+?628|08)/, IN: /^(\+?91)?[6-9]\d{9}$/, PH: /^(\+?639|09)/, VN: /^(\+?84[35789]|0[35789])/, CN: /^(\+?86)?1\d{10}$/, TW: /^(\+?8869|09)/, SG: /^(\+?65)?[89]\d{7}$/, HK: /^(\+?852)?[569]\d{7}$/ };

const clean = (s) => { const t = (s ?? "").replace(/\s+/g, " ").replace(/^[\s,]+|[\s,]+$/g, ""); return t && t === t.toUpperCase() && /[A-Z]{4}/.test(t) ? t.toLowerCase().replace(/(^|[\s\-'/(])([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/'S\b/g, "'s") : t; };

export function website(u) {
  try {
    const x = new URL(u);
    return /^https?:$/.test(x.protocol) && x.hostname.includes(".") && !SOCIAL.test(x.hostname) && !x.username && x.href.length <= 300 ? x.origin + (x.pathname === "/" ? "/" : x.pathname) : null;
  } catch { return null; }
}
/** A mobile number is more likely to be a person's than a club's, so it's left out. */
export function phone(p, country) {
  const d = (p ?? "").replace(/[^\d+]/g, "");
  if (d.replace(/\D/g, "").length < 8 || d.length > 16) return null;
  return MOBILE[country]?.test(d) ? null : d;
}

/** Headings where a golf club sometimes ends up. A shop, a range or a coach has its own heading, and isn't one of these. */
const FILED_AS = /^(social_or_community_service|sports_and_recreation|sport_league|private_association|country_club|sport_or_fitness_facility|stadium_arena|park|resort|lodging|hotel|historic_site|arts_and_entertainment|event_venue|lake|gym|travel_service|tennis_court|restaurant|bar|swimming_pool|party_and_event_planning|amusement_park|real_estate_service|professional_service)$/;
const CLUB_NAME = /golf\s*(&|and|\+|y|et|und)?\s*(country|yacht|tennis|racquet|beach|polo)?\s*(&|and)?\s*(country)?\s*(club|course|links|klubb?)\b|(club|campo|parcours|cancha)\s*(de|di|do)\s*golf|golf\s*(de|du|di|d')\b|golf-?(klubb?|bana|bane|platz|park|anlage|baan|kenttä|vereniging|club)|g\s*&\s*c\.?c|ゴルフ(倶楽部|クラブ|場|コース)|カントリー(クラブ|倶楽部)|(골프|컨트리)\s?(클럽|장)|高尔夫(球场|俱乐部|球会|球場)|高爾夫(球場|俱樂部)|гольф[- ]?(клуб|курорт|поле)/i;
const COUNTRY_CLUB_KIND = /^(social_or_community_service|sport_league|private_association|country_club|sports_and_recreation|stadium_arena|sport_or_fitness_facility)$/;
const NOT_THE_COURSE = /\b((ban|bahnen|bowlers|mini|midget)golf\w*|discgolf\w*|disc|swin\w*|clubhouse|road|rd|street|stays?|suites|villas?|homes?|apartments?|condo\w*|estates|hoa|league|ligue|section|team|union|federation|association|maintenance|office|parking|pool|grill|restaurant|lounge|kitchen|catering|weddings?|ladies|women'?s|men'?s|juniors?|seniors?|former|closed|gun|tennis club)\b|グラウンド|グランドゴルフ|パーク|파크골프|스크린/i;
/** Whether something filed under another heading is a golf course all the same. In North America a country club usually is. */
export function hiddenCourse(r) {
  if (r.kind && !FILED_AS.test(r.kind)) return false;
  if (NOT_THE_COURSE.test(r.name) || r.confidence < (website(r.website) ? 0.7 : 0.85)) return false;
  return CLUB_NAME.test(r.name) || (/country club/i.test(r.name) && ["US", "CA"].includes(r.country) && COUNTRY_CLUB_KIND.test(r.kind ?? ""));
}

const PLAIN_WORDS = new Set("golf club course country the and links resort llc inc ltd gmbh".split(" "));
/** Whether the address on the web is the club's own: it says golf, or a word from the club's name. */
function ownSite(r) {
  const w = website(r.website), host = w && new URL(w).hostname.toLowerCase();
  return !!host && (/golf|links/.test(host) || normaliseName(r.name ?? "").split(" ").some((t) => t.length > 3 && !PLAIN_WORDS.has(t) && host.includes(t)));
}
/** A company register gives an office, not always the course. It's believed when the list is nearly certain, or fairly sure and the club has a website of its own. */
const PAPERWORK = /\b(retirement|401\s?k|plan|trust|fund|holdings?|propert(y|ies)|advisors?|specialists?|solutions|sales|hire|magazines?|asociaci[oó]n|federaci[oó]n|foundation|employees?|management|hospital|kitchen|maintenance)\b/i;
const onRegister = (r) => r.from.includes("BrightQuery") && !r.from.some((d) => ["meta", "Foursquare", "Microsoft"].includes(d));
const surelyAClub = (r) => !PAPERWORK.test(r.name ?? "") && ((r.kind === undefined && r.confidence >= 0.95 && !!website(r.website) && CLUB_NAME.test(r.name ?? "") && !NOT_THE_COURSE.test(r.name)) || (r.confidence >= 0.9 && !!r.name && ownSite(r) && hiddenCourse(r)));

const NAMED_LIKE_A_CLUB = /\b(club|course|greens|fairways|dunes|national|municipal|oaks|creek|hills?|ridge|valley|lakes?|pines|woods|springs?|ranch|landing|preserve|reserve|crossings?|plantation|resort|point|cape|islands?|trails?|run|bay|highlands?|heights|forest|river|glen|grove|meadows?|canyon|mountain|bluffs?|trace|hollow|shores?|harbou?r|falls|bend|crest|rock|eagle|fox|deer|bear|hawk|wolf|heron)\b/i;
const ANOTHER_SPORT = /tennis|curling|beer|camper|rv park|\brange\b|villages|garden|\ba ?a\b|parfit|racquet|pickleball|padel|surf|sail|yacht|swim|pool|billiard|bowl|croquet|soccer|football|baseball|hockey|\bsk[iy]\b|gun|rod|shoot|riding|equest|horse|saddle|polo|fitness|social|sport|virtual|indoor|simulat|lounge|putt|swing|holey|green club|twirl|disc|bar\b|grill|condo|apartment|homes?\b|senior|elks|lodge|cannabis|dispensary|\bstrip\b|night|nude|gentlem|casino|propert|agronomy|academy|experience|\d(st|nd|rd|th)\b|\b(race|online|3d) |pon(y|ey)|archery|strateg|\bgate\b|event|wedding|hotel|church|school|caf[eé]|store|shop|museum|cemetery|marina|camp|theat|brew|\bhole\b|parking|pavilion|studio|coach|adventures?\b|foundation|recreation area|management/i;
/** Names golfers know without the word: TPC Sawgrass, PGA West, and a resort's numbered courses. */
const KNOWN_NAME = /\bTPC\b|^PGA (National|West|Riviera|Catalunya|Village)\b|\bNo\.? ?\d+$|\bNumber \d+$|\bcourse\b/i;
/** "Out Course" is half of somewhere else. */
const HALF_A_NAME = /^(the )?(in|out|hill|lake|valley|forest|east|west|north|south|old|new|championship|main|\\S+ course (at|of))\s*course$/i;
const knownName = (r) => r.kind === undefined && !HALF_A_NAME.test(r.name) && r.confidence >= 0.75 && KNOWN_NAME.test(r.name) && !ANOTHER_SPORT.test(r.name) && !NOT_THE_COURSE.test(r.name) && !/instruct|lessons?|professional/i.test(r.name);
/** "Dismal River Club" is filed as a golf course and doesn't say so in its name. That's a North American habit. */
const golfWithoutSaying = (r) => knownName(r) || r.kind === undefined && ["US", "CA"].includes(r.country) && r.confidence >= 0.92 && !!website(r.website) && NAMED_LIKE_A_CLUB.test(r.name) && !ANOTHER_SPORT.test(r.name) && !NOT_THE_COURSE.test(r.name);

export function choose(rows, countries) {
  const left = {};
  const out = (why) => { left[why] = (left[why] ?? 0) + 1; return false; };
  const good = rows.filter((r) => {
    if (countries && !countries.includes(r.country)) return out("in another country");
    if (r.status === "permanently_closed") return out("closed for good");
    if (r.checked === true) return true; // Looked at by hand: "Leopard Creek" is a famous course that says nothing of the sort.
    if (onRegister(r) && !surelyAClub(r)) return out("only on a company register");
    if (!r.name || !(GOLF.test(r.name) || (PLACE.test(r.name) && /golf/i.test(website(r.website) ?? "")) || golfWithoutSaying(r))) return out("no golf in the name");
    if ((NOT_A_VENUE.test(r.name) && !knownName(r)) || NOT_A_VENUE_LOCAL.test(r.name) || (ONLY_PRACTICE.test(r.name) && !COURSE.test(r.name.replace(/driving range|academy/gi, "")))) return out("a shop, coach, society or similar");
    if (r.kind !== undefined && !hiddenCourse(r)) return out("filed as something else, and not clearly a course");
    if (r.confidence < 0.6) return out("Overture isn't sure it exists");
    return true;
  }).sort((a, b) => onRegister(a) - onRegister(b) || b.confidence - a.confidence || (b.from.length - a.from.length) || (a.id < b.id ? -1 : 1));

  // The same club is often listed twice. Keep the entry Overture is surest of, and a proper listing before a company register's.
  const grid = new Map();
  const cell = (la, lo) => `${la},${lo}`;
  // Some are pinned kilometres apart, so the same name with the same postcode or website counts too.
  const host = (r) => { const w = website(r.website); return w && new URL(w).hostname.replace(/^www\./, ""); };
  const byKey = new Map();
  const kept = good.filter((r) => {
    const keys = [r.postcode && `p:${r.country}${r.postcode.replace(/\s/g, "").toUpperCase()}`, host(r) && `w:${host(r)}`].filter(Boolean);
    if (keys.some((key) => (byKey.get(key) ?? []).some((o) => nameScore(r.name, o.name) >= 0.9 && distanceM(r, o) < 40_000))) return out("listed twice");
    const [a, b] = [Math.floor(r.lat / 0.03), Math.floor(r.lon / 0.05)];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const k of grid.get(cell(a + i, b + j)) ?? []) if (matchPlaces(r, k).verdict === "same" || (distanceM(r, k) < 3500 && normaliseName(r.name) === normaliseName(k.name))) return out("listed twice");
    grid.set(cell(a, b), [...(grid.get(cell(a, b)) ?? []), r]);
    for (const key of keys) byKey.set(key, [...(byKey.get(key) ?? []), r]);
    return true;
  });
  // Map order, so neighbours are uploaded and checked together.
  kept.sort((a, b) => Math.floor(a.lat * 4) - Math.floor(b.lat * 4) || a.lon - b.lon);
  return { kept, left };
}

export function toRow(r) {
  const values = { name: clean(r.name).replace(/,?\s+(inc|llc|l\.l\.c|lc|ltd|corp)\.?$/i, "").replace(/[\s・]*(レストラン|管理事務所|コースコース管理事務所)$/, "").replace(/(?<=\s)([DL])['’](\p{L})/gu, (_, a, b) => `${a.toLowerCase()}'${b.toUpperCase()}`).replace(/\bE\. ?v\.?(?=\s|$)/g, "e.V.").slice(0, 200), country_code: r.country, latitude: Number(r.lat.toFixed(6)), longitude: Number(r.lon.toFixed(6)) };
  const locality = clean(r.locality);
  const add = (k, v) => { if (v && v.length <= 300) values[k] = v; };
  add("address", clean(r.address)); add("locality", / ED$/i.test(r.locality ?? "") ? null : locality); add("region", REGION[r.region]); add("postcode", (r.postcode ?? "").trim().toUpperCase());
  add("phone", phone(r.phone, r.country)); add("website", website(r.website));
  return { id: { system: "overture", value: r.id }, values };
}

const common = { kind: "open_data", terms_url: "https://docs.overturemaps.org/attribution", can_store: true, can_redistribute: true, can_use_with_ai: true, share_alike: false, max_cache_days: null };
export const SOURCES = [
  { ...common, name: "Overture Maps places", licence: "CDLA-Permissive-2.0", attribution: "Overture Maps Foundation, overturemaps.org", notes: "Built from Meta and Microsoft listings. Holds no OpenStreetMap data." },
  { ...common, name: "Overture Maps places (Foursquare)", licence: "Apache-2.0", attribution: "Overture Maps Foundation, overturemaps.org. Includes Foursquare OS Places, © Foursquare Labs, Inc., changed by Wedge.", notes: "Rows that use Foursquare's open listings. A copy of the Apache 2.0 licence has to go with any bulk copy." },
];

export function hubFile(rows, { area, release, checked, countries }) {
  const { kept, left } = choose(rows, countries);
  const fsq = (r) => r.from.includes("Foursquare");
  const url = `https://overturemaps-us-west-2.s3.amazonaws.com/?prefix=release/${release}`;
  const list = (source, some) => ({ source, title: `${area} golf venues, ${source.replace("Overture Maps places", "Overture")}`, url, fetched_at: `${release.slice(0, 10)}T00:00:00Z`, rows: some.map(toRow) });
  const venues = [list(SOURCES[0].name, kept.filter((r) => !fsq(r))), list(SOURCES[1].name, kept.filter(fsq))].filter((v) => v.rows.length);
  return { file: { hub_file: 1, title: `${area} golf venues`, sources: SOURCES.filter((s) => venues.some((v) => v.source === s.name)).map((s) => ({ ...s, date_checked: checked })), venues }, left };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [src, dst, area, release, only] = process.argv.slice(2);
  const rows = readFileSync(src, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const { file, left } = hubFile(rows, { area, release, checked: new Date().toISOString().slice(0, 10), countries: only?.split(",") });
  writeFileSync(dst, JSON.stringify(file));
  console.log(`${rows.length} read. ${file.venues.map((v) => `${v.source}: ${v.rows.length}`).join(". ")}. Left out:`, left);
}
