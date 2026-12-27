/**
 * What golf club websites say in the languages golf is mostly played in outside English: French, German, Spanish,
 * Italian, Portuguese, Dutch, Swedish, Danish, Norwegian and Japanese. Words and patterns only, no model.
 */
const N = "(9|18|27|36|45|54)", Y = "(1[89]\\d\\d|20[0-2]\\d)";
/** A word on its own. \b only knows English letters, so "weiß" and "trouvé" would end in the wrong place. */
export const word = (list, flags = "iu") => new RegExp(`(?<!\\p{L})(?:${list})(?!\\p{L})`, flags);

const HOLES = [
  `(?:parcours|golf|links|terrain)(?:\\s\\p{L}+){0,3}\\s(?:de\\s|à\\s)?${N}\\s?trous`, `${N}\\s?trous\\s(?:par|homologué|d'exception|de\\schampionnat)`,
  `${N}[\\s-]?loch[\\s-]?(?:\\p{L}+[\\s-]){0,2}(?:\\p{L}*platz|\\p{L}*anlage|\\p{L}*course|\\p{L}*kurs)(?!\\p{L})`,
  `(?:campo|campos|recorrido)(?:\\s\\p{L}+){0,3}\\sde\\s${N}\\shoyos`, `${N}\\shoyos\\s(?:par|de\\scampeonato)`,
  `(?:campo|percorso)(?:\\s\\p{L}+){0,3}\\s(?:da|di|a)\\s${N}\\sbuche`, `(?:campo|percurso)(?:\\s\\p{L}+){0,3}\\s(?:de|com)\\s${N}\\sburacos`,
  `${N}[\\s-]?håls?[\\s-]?(?:\\p{L}+\\s)?\\p{L}*ban`, `${N}[\\s-]?hull(?:er)?s?[\\s-]?(?:\\p{L}+\\s)?\\p{L}*ban`, `${N}[\\s-]?holes?[\\s-]?(?:\\p{L}+\\s)?\\p{L}*baan`,
  `${N}\\s?(?:ホールズ?|h)[\\s・、,/／（(]*(?:par|パー)`,
].map((p) => new RegExp(`(?<![\\d.,])${p}`, "giu"));
const MANY = word("mini|minigolf|adventure|deux|trois|zwei|drei|dos|tres|due|tre|dois|três|två|to|twee|drie|deuxième|zweite[rn]?|segundo|secondo|segunda|andra|anden|tweede|autre|weitere[rn]?|kurz|übungs|compact|pitch");
/** How many holes a line says the course has: [18]. More than one course gives [null], which counts as "it doesn't say". */
export function holesAbroad(line) {
  return HOLES.flatMap((re) => [...line.matchAll(re)]).map((m) => (MANY.test(line.slice(Math.max(0, m.index - 24), m.index + m[0].length)) ? { value: null, at: m.index } : { value: Number(m.slice(1).find(Boolean)), at: m.index, len: m[0].length }));
}

const YEARS = [
  `(?:fondée?|créée?|inaugurée?|ouverte?)\\s(?:officiellement\\s)?(?:en|depuis)\\s(?:\\p{L}+\\s)?${Y}`, `(?:gegründet|eröffnet|gründung|gegr\\.|gründungsjahr)[^.\\n\\d|]{0,25}${Y}`, `(?:seit|jahre?|in|wurde)\\s${Y}[^.\\n\\d|]{0,25}(?:gegründet|eröffnet)`,
  `(?:fundad[oa]|inaugurad[oa]|cread[oa]|abert[oa])\\s(?:\\p{L}+\\s)?(?:en|em)\\s(?:\\p{L}+\\s)?(?:de\\s)?${Y}`, `(?:fondat[oa]|nat[oa]|inaugurat[oa]|aperto)\\s(?:\\p{L}+\\s)?nel\\s${Y}`,
  `(?:grundad|grundades|bildades|invigdes|stiftet|etablert|etableret|åpnet|indviet|opgericht|geopend|gesticht)[^.\\n\\d|]{0,20}${Y}`, `${Y}年[^。\\n\\d]{0,8}(?:開場|オープン|開業)`, `開場(?:年月日|年月|日|年)?[\\s:：|]*(?:\\p{L}+\\d+年[（(])?${Y}年`,
].map((p) => new RegExp(`(?<!\\p{L})${p}`, "giu"));
const NOT_START = /club-?\s?house|clubhaus|casa club|klubbhus|klubhus|restaurant|ristorante|hotel|hôtel|sociét|société|entreprise|firma|empresa|azienda|schule|école|escuela|scuola|クラブハウス|レストラン|ホテル|会社|練習場/iu;
export function yearsAbroad(line) {
  return YEARS.flatMap((re) => [...line.matchAll(re)]).filter((m) => !NOT_START.test(line.slice(Math.max(0, m.index - 40), m.index + m[0].length + 20)) && Number(m[1]) <= new Date().getFullYear()).map((m) => ({ value: Number(m[1]), at: m.index, len: m[0].length }));
}

/** "Designed by", in each language. What follows is a name, if it's anyone. */
export const DESIGNED_BY = /(?<!\p{L})(?:(?:dessinée?|conçue?|imaginée?|signée?)(?:\s+et\s+\p{L}+)?\s+par(?:\sl['’]architecte)?|(?:entworfen|gestaltet|designt|geplant)\s+von|von(?=\s+(?:\p{Lu}[\p{L}.'’-]*\s+){2,4}(?:entworfen|gestaltet|designt|geplant))|(?:diseñad[oa]|proyectad[oa]|desenhad[oa]|projetad[oa])\s+por|(?:disegnat[oa]|progettat[oa])\s+da(?:l|ll['’])?|(?:ritad|designad)\s+av|(?:tegnet|designet)\s+a[fv]|ontworpen\s+door|(?:architecte|architekt|platzarchitekt|golfplatzarchitekt|arquitecto|architetto|banarkitekt|golfarkitekt|golfbaanarchitect)(?:\s+(?:du|des|de|del|der)\s\p{L}+)?\s*[:|])\s*/iu;
export const COURSE_WORD = /parcours|\p{L}*platz\b|anlage|campo|percorso|percurso|recorrido|\p{L}{2,}s?ban(?:a|an|en|e)\b|golfbaan|\bbanan?\b|\bbanen?\b|\bbaan\b|trous|\bloch\b|hoyos|buche|buracos|arkitekt|architekt|architett|arquitect|architecte/iu;
/** 設計者 井上誠一. A name in Japanese is a few characters, with nothing after it that makes it a company. */
export function designerJa(line) {
  const m = /(?:コース)?設計(?:者|監修)?[\s:：|／/]+([\p{Script=Han}]{2,4}[\s　]?[\p{Script=Han}\p{Script=Hiragana}]{0,4}|[\p{Script=Katakana}ー]+(?:[・\s　][A-Z.]*[\p{Script=Katakana}ー]+){1,3})(?=$|[\s　|。、,（(氏])/u.exec(line);
  return m && !/会社|設計|事務所|建設|株式|工業|管理|監修|年|コース|ホール|クラブ/u.test(m[1]) ? { value: m[1].trim(), at: m.index } : null;
}

/** Whether a value can stand by the words it came from, for facts read in another language. */
export const standsAbroad = (field, value, words) => (field === "opened_year" ? yearsAbroad(words) : field === "holes_total" ? holesAbroad(words) : []).some((h) => h.value === value);

/** Above some hours, it means they're somebody else's: the kitchen, the office, the range. */
export const NOT_COURSE_HOURS = word("restaurant|restauration|gastronomie|ristorante|restaurante|restaurang|bistrot?|küche|cuisine|cocina|cucina|kök|køkken|keuken|bar|café|kiosk|büro|bureau|sekretariat|secrétariat|secretar[ií]a|segreteria|kansli|kontor|kantoor|accueil téléphonique|driving range|übungsanlage|practice|piscine|spa|hotel|hôtel|école|escuela|レストラン|練習場|フロント|電話|受付");

const SWAP = [
  ["lundis?|montags?|lunes|lunedì|segunda-feira|måndag(?:ar)?|mandag|maandag|月曜日?", "Monday"], ["mardis?|dienstags?|martes|martedì|terça-feira|tisdag(?:ar)?|tirsdag|dinsdag|火曜日?", "Tuesday"], ["mercredis?|mittwochs?|miércoles|mercoledì|quarta-feira|onsdag(?:ar)?|woensdag|水曜日?", "Wednesday"],
  ["jeudis?|donnerstags?|jueves|giovedì|quinta-feira|torsdag(?:ar)?|donderdag|木曜日?", "Thursday"], ["vendredis?|freitags?|viernes|venerdì|sexta-feira|fredag(?:ar)?|vrijdag|金曜日?", "Friday"], ["samedis?|samstags?|sonnabend|sábados?|sabato|lördag(?:ar)?|lørdag|zaterdag|土曜日?", "Saturday"], ["dimanches?|sonntags?|domingos?|domenica|söndag(?:ar)?|søndag|zondag|日曜日?", "Sunday"],
  ["tous les jours|7j\\s?/\\s?7j?|täglich|todos los días|tutti i giorni|todos os dias|dagligen|dagligt|daglig|alla dagar|alle dage|alle dager|dagelijks|年中無休", "Monday to Sunday"],
  ["fermée?|geschlossen|ruhetag|cerrado|chiuso|fechado|stängt|lukket|stengt|gesloten|定休日", "closed"],
  ["coucher du soleil|tombée de la nuit|sonnenuntergang|einbruch der dunkelheit|dämmerung|anochecer|puesta de sol|tramonto|pôr do sol|solnedgång|solnedgang|zonsondergang|日没", "dusk"],
  ["à|au|jusqu['’]à|bis(?: zum| zur)?|hasta(?: el| la)?|al|alle|fino a[l]?|às|até|till|til|tot", "to"], ["ouverte?|geöffnet|abierto|aperto|aberto|öppet|åpent|åbent|geopend|de|von|desde las|desde|dalle|das|fra|från|van", "from"], ["et|und|y|e|och|og|en", "and"],
].map(([from, to]) => [word(from, "giu"), to]);
const SEASON = /janvier|février|avril|juillet|août|septembre|octobre|novembre|décembre|hiver|été|haute saison|basse saison|januar|februar|märz|oktober|dezember|sommer|winter|vinter|sommar|enero|febrero|marzo|abril|mayo|junio|julio|agosto|octubre|noviembre|diciembre|invierno|verano|temporada|gennaio|aprile|maggio|giugno|luglio|settembre|ottobre|dicembre|inverno|estate|stagione|temporada|säsong|sæson|sesong|seizoen|月～|月〜/iu;
/** A line about opening times, with its days and small words in English so one set of rules can read it. Null when it's about a season. */
export function hoursInEnglish(line) {
  if (line.length > 160 || SEASON.test(line)) return null;
  let s = line.replace(/(\d{1,2})\s?h\s?(\d\d)(?!\d)/gi, "$1:$2").replace(/(\d{1,2})\s?h(?:eures|rs?)?(?![\p{L}\d])/giu, "$1:00").replace(/(\d{1,2})[.:](\d\d)\s?uhr/gi, "$1:$2").replace(/(\d{1,2})\s?uhr/gi, "$1:00").replace(/kl\.?\s(?=\d)/gi, "");
  if (/^(mo|di|mi|do|fr|sa|so)\.?\s*(?:[-–:]|bis|und|\d)/i.test(s)) s = s.replace(/(?<!\p{L})(Mo|Di|Mi|Do|Fr|Sa|So)\.?(?=\s*(?:[-–:|]|bis|und|\d|$))/gu, (d) => ({ Mo: "Monday", Di: "Tuesday", Mi: "Wednesday", Do: "Thursday", Fr: "Friday", Sa: "Saturday", So: "Sunday" })[d.slice(0, 2)]);
  for (const [from, to] of SWAP) s = s.replace(from, to);
  // "a" is "to" between two times or two days, and a small word anywhere else.
  s = s.replace(/(\d|day) (?:a|e) (?:las? )?(?=\d|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day)/g, (m, d) => `${d} ${/ e /.test(m) ? "and" : "to"} `);
  return s.replace(/\b(from|to|and)(\s+\1\b)+/g, "$1").replace(/^(?:(?:du|from|we are|le golf est|\p{L}+zeiten|horaires?|horarios?|orari[oa]?|öppettider|åbningstider|åpningstider|openingstijden|営業時間)[\s:]+)+(?=[A-Z][a-z]+day\b)/iu, "").replace(/\s+/g, " ").trim();
}
