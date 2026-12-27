/**
 * Turns open government and community lists of golf venues into files the hub's Upload button takes.
 *   npx tsx scripts/open-file.mjs france dataes.json out.json 2026-12-23
 *   npx tsx scripts/open-file.mjs finland lipas.json out.json 2026-12-23
 *   npx tsx scripts/open-file.mjs wikidata sparql.json out.json 2026-12-23 venues.jsonl
 *   npx tsx scripts/open-file.mjs utah|bc features.geojson out.json 2026-12-23
 *   npx tsx scripts/open-file.mjs mexico|victoria|quebec|basque|catalonia rows.json out.json 2026-12-23
 * Mexico's and Quebec's CSV, Victoria's spreadsheet and the Basque XML go in as a JSON list of rows, with the columns named as they came.
 * The date is the day the list was downloaded. Where each list comes from is in its SOURCES entry.
 * Only what a list says is claimed. Anything unclear is left out and counted, never guessed.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { distanceM, matchPlaces } from "@hub/matching";
import { choose, phone, website } from "./venues-file.mjs";

const open = { kind: "open_data", can_store: true, can_redistribute: true, can_use_with_ai: true, share_alike: false, max_cache_days: null };
export const SOURCES = {
  france: { ...open, name: "Data ES (France)", licence: "Licence Ouverte 2.0", terms_url: "https://github.com/etalab/licence-ouverte/blob/master/LO.md", attribution: "Ministère chargé des Sports, Data ES", notes: "France's national list of sports facilities. Gives courses, practice areas and the year each opened." },
  finland: { ...open, name: "LIPAS (Finland)", licence: "CC BY 4.0", terms_url: "https://www.jyu.fi/en/lipas-sport-facility-gis-database", attribution: "LIPAS, University of Jyväskylä, lipas.fi", notes: "Finland's national list of sports facilities. Gives holes, practice areas and the year each opened." },
  wikidata: { ...open, name: "Wikidata", licence: "CC0 1.0", terms_url: "https://www.wikidata.org/wiki/Wikidata:Licensing", attribution: "Wikidata", notes: "Opening years, designers and websites. Written by volunteers, so only used for venues another list also has." },
  utah: { ...open, name: "Utah Golf Courses (UGRC)", licence: "CC BY 4.0", terms_url: "https://gis.utah.gov/documentation/policy/license/", attribution: "Utah Geospatial Resource Center (UGRC), changed by Wedge", notes: "Outlines traced by the state from aerial photos, with holes. The state says it worked from the Utah Golf Association's list." },
  bc: { ...open, name: "Golf Courses (GeoBC)", licence: "Open Government Licence, British Columbia", terms_url: "https://www2.gov.bc.ca/gov/content?id=A519A56BC2BF44E4A008B33FCF527F61", attribution: "Contains information licensed under the Open Government Licence, British Columbia", notes: "The province's own list of golf courses, with addresses." },
  mexico: { ...open, name: "DENUE (Mexico)", licence: "Términos de Libre Uso de la Información del INEGI", terms_url: "https://www.inegi.org.mx/inegi/terminos.html", attribution: "Fuente: INEGI, Directorio Estadístico Nacional de Unidades Económicas (DENUE) 11_2026. Changed by Wedge. INEGI doesn't endorse this use", notes: "Mexico's national business directory, golf courses only. Anyone shown this data must be told it was changed and that INEGI doesn't endorse it." },
  victoria: { ...open, name: "Sport and Recreational Facilities (Victoria)", licence: "CC BY 4.0", terms_url: "https://creativecommons.org/licenses/by/4.0/", attribution: "State of Victoria, Sport and Recreational Facilities list, changed by Wedge", notes: "Holes and addresses. The list itself dates from August 2020, so it only adds to venues another list also has." },
  quebec: { ...open, name: "Tourist attractions (Quebec)", licence: "CC BY 4.0", terms_url: "https://www.donneesquebec.ca/licence/", attribution: "Gouvernement du Québec, Données Québec, changed by Wedge", notes: "The province's own tourism list, golf courses only, with addresses, phone numbers and websites." },
  catalonia: { ...open, name: "Sports facilities (Catalonia)", licence: "Open licence, Generalitat de Catalunya", terms_url: "https://tramits.gencat.cat/ca/ajuda/avis_legal/", attribution: "Generalitat de Catalunya, Cens d'Equipaments Esportius de Catalunya, changed by Wedge", notes: "Catalonia's register of sports facilities, golf only. Gives the name, town and place, not the number of holes." },
  basque: { ...open, name: "Open Data Euskadi (Basque Country)", licence: "CC BY 4.0", terms_url: "https://opendata.euskadi.eus/", attribution: "Open Data Euskadi, Basque Government, changed by Wedge", notes: "The Basque Government's tourism list, golf courses only, with addresses, phone numbers and websites." },
};
const URLS = {
  quebec: "https://www.donneesquebec.ca/",
  basque: "https://opendata.euskadi.eus/",
  catalonia: "https://analisi.transparenciacatalunya.cat/d/5zd6-bk6r",
  utah: "https://gis.utah.gov/products/sgid/recreation/golf-courses/",
  bc: "https://catalogue.data.gov.bc.ca/dataset/golf-courses",
  mexico: "https://www.inegi.org.mx/app/descarga/?ti=6",
  victoria: "https://discover.data.vic.gov.au/dataset/sport-and-recreational-facilities-list",
  france: "https://equipements.sports.gouv.fr/explore/dataset/data-es/",
  finland: "https://www.lipas.fi/",
  wikidata: "https://query.wikidata.org/",
};
const TITLE = { quebec: "Golf courses in Quebec, tourism list", basque: "Golf courses in the Basque Country, tourism list", catalonia: "Golf venues in Catalonia, sports facilities register", france: "Golf venues in France, Data ES", finland: "Golf venues in Finland, LIPAS", wikidata: "Golf course facts, Wikidata", utah: "Golf courses in Utah, UGRC", bc: "Golf courses in British Columbia, GeoBC", mexico: "Golf courses in Mexico, DENUE", victoria: "Golf courses in Victoria, state facilities list" };

const SMALL = /(?<=[\s'’-])(De|Del|Du|Des|D|La|Le|Les|L|Et|Sur|Sous|En|Aux?)(?=[\s'’-])/g;
/** Capitals throughout are a form-filling habit, not a name. */
export const tidy = (s) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  if (!/\p{L}{4}/u.test(t) || t !== t.toUpperCase()) return t;
  return t.toLowerCase().replace(/(^|[\s\-'’/(])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(SMALL, (w) => w.toLowerCase());
};
const thisYear = new Date().getUTCFullYear();
const year = (v) => { const y = Number(String(v ?? "").slice(0, 4)); return Number.isInteger(y) && y >= 1400 && y <= thisYear ? y : null; };
const row = (system, value, v) => ({ id: { system, value: String(value) }, values: Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null && x !== undefined && x !== "" && String(x).length <= 300)) });
const at = (n) => Number(Number(n).toFixed(6));
/** "Golf" or "Golf public" says what it is, not which. It can add to a club we have but doesn't make a new one. */
const NAMELESS = /^(terrain de )?golf( (public|compact|municipal|blue green))?$/i;

/** One line per course or practice area, so a venue is put back together from its lines. */
export function france(lines, out) {
  const sites = new Map();
  for (const l of lines) sites.set(l.inst_numero, [...(sites.get(l.inst_numero) ?? []), l]);
  return [...sites].flatMap(([id, all]) => {
    const live = all.filter((l) => l.inst_hs_bool !== "Oui");
    const [full, nine] = ["1202", "1204"].map((c) => live.filter((l) => l.equip_type_code === c));
    const courses = [...full, ...nine];
    if (!courses.length) return out("no 9 or 18 hole course");
    const s = courses[0];
    const [lat, lon] = [s.equip_coordonnees?.lat, s.equip_coordonnees?.lon];
    if (!s.inst_nom || lat == null || lon == null) return out("no name or place");
    // Three or more lines are often the same nines counted in different pairs, so no total is claimed.
    const holes = courses.length <= 2 ? full.length * 18 + nine.length * 9 : null;
    const years = courses.map((l) => year(l.equip_service_date)).filter(Boolean);
    return [{ ...(NAMELESS.test(s.inst_nom.trim()) && { only_known: true }), ...row("data_es", id, {
      name: tidy(s.inst_nom), country_code: "FR", latitude: at(lat), longitude: at(lon), address: tidy(s.inst_adresse), locality: s.new_name, region: s.reg_nom, postcode: s.inst_cp,
      website: website(courses.map((l) => l.equip_url).find(Boolean)), holes_total: holes, opened_year: years.length ? Math.min(...years) : null, driving_range: live.some((l) => l.equip_type_code === "1205") ? "yes" : null,
    }) }];
  });
}

/** What several names all start with: "Aulanko Golf Hugo" and "Aulanko Golf Eversti" are both at Aulanko Golf. */
function shared(names) {
  const all = names.map((x) => x.split(/\s+/)), n = all[0].findIndex((w, i) => all.some((a) => a[i] !== w));
  return (n < 0 ? all[0] : all[0].slice(0, n)).join(" ").replace(/[\s/,-]+$/, "").replace(/Golfin$/, "Golf");
}

/** Finland lists every course, so a club with three has three entries. They become one venue with the holes added up, under the name they share. */
const site = (v) => (v.website ? new URL(v.website).hostname.replace(/^www\./, "") : null);
export const finland = (lines, out) => oneEach(courses(lines, out), out);
export function oneEach(rows, out) {
  const clubs = [];
  for (const r of rows) {
    const v = r.values, club = clubs.find(([{ values: k }]) => site(k) && site(k) === site(v) && distanceM({ lat: k.latitude, lon: k.longitude }, { lat: v.latitude, lon: v.longitude }) < 4000 && /golf/i.test(shared([k.name, v.name])));
    if (club) { club.push(r); out("another course at a club already here"); } else clubs.push([r]);
  }
  return clubs.map((all) => {
    const [first] = all.sort((a, b) => (b.values.holes_total ?? 0) - (a.values.holes_total ?? 0)), holes = all.map((r) => r.values.holes_total), years = all.map((r) => r.values.opened_year).filter(Boolean);
    return { ...first, values: { ...first.values, name: shared(all.map((r) => r.values.name)).split(" / ")[0], ...(holes.every(Boolean) && { holes_total: holes.reduce((a, b) => a + b, 0) }), ...(years.length && { opened_year: Math.min(...years) }), ...(all.some((r) => r.values.driving_range) && { driving_range: "yes" }) } };
  });
}

function courses(lines, out) {
  return lines.flatMap((l) => {
    const p = l.location?.coordinates?.wgs84;
    if (l.type?.name !== "Golf course") return out("a training area");
    if (!l.name || !p) return out("no name or place");
    const holes = l.properties?.holesCount;
    return [row("lipas", l.sportsPlaceId, {
      name: l.name.trim(), country_code: "FI", latitude: at(p.lat), longitude: at(p.lon), address: l.location.address, locality: l.location.city?.name, postcode: l.location.postalCode,
      website: website(/^https?:/.test(l.www ?? "") ? l.www : `https://${l.www ?? ""}`), phone: phone(l.phoneNumber, "FI"), holes_total: Number.isInteger(holes) && holes > 0 ? holes : null, opened_year: year(l.constructionYear), driving_range: l.properties?.range ? "yes" : null,
    })];
  });
}

/** `known` is the worldwide venue list. A course only Wikidata has heard of may have closed years ago. */
export function wikidata(answer, out, known) {
  const grid = new Map();
  const cell = (la, lo) => `${Math.floor(la * 20)},${Math.floor(lo * 20)}`;
  for (const k of known) grid.set(cell(k.lat, k.lon), [...(grid.get(cell(k.lat, k.lon)) ?? []), k]);
  const items = new Map();
  for (const b of answer.results.bindings) {
    const it = items.get(b.i.value) ?? {};
    for (const [k, v] of Object.entries(b)) (it[k] ??= new Set()).add(v.value);
    items.set(b.i.value, it);
  }
  const only = (s) => (s?.size === 1 ? [...s][0] : null);
  return [...items].flatMap(([url, it]) => {
    const id = url.split("/").pop();
    const [name, cc, coord] = [only(it.iLabel), only(it.cc), only(it.coord)];
    if (it.end) return out("closed");
    if (!name || /^Q\d+$/.test(name) || !cc || !coord) return out("no single name, country and place");
    const m = /^Point\((\S+) (\S+)\)$/.exec(coord);
    if (!m) return out("no single name, country and place");
    const [lon, lat] = [Number(m[1]), Number(m[2])];
    const near = [-0.05, 0, 0.05].flatMap((a) => [-0.05, 0, 0.05].flatMap((b) => grid.get(cell(lat + a, lon + b)) ?? []));
    const listed = near.some((k) => distanceM({ lat, lon }, k) < 3000 && matchPlaces({ name, lat, lon }, k).verdict === "same");
    // An entry with no website could have closed years ago without anyone noting it, so only a club with one is added.
    if (!listed && (!website(only(it.web)) || /practice|adventure|mini|museum/i.test(name) || near.some((k) => distanceM({ lat, lon }, k) < 1200))) return out("not on the worldwide list");
    const people = [...(it.archLabel ?? [])].filter((a) => !/^Q\d+$/.test(a)).sort();
    const facts = { website: website(only(it.web)), opened_year: year(only(it.open) ?? only(it.start)), designer: people.join(", ") || null };
    return [{ ...row("wikidata", id, { name, country_code: cc, latitude: at(lat), longitude: at(lon), ...facts }), ...(listed && { only_known: true }) }];
  });
}

/** The middle of a shape's outline, by area, so a long thin course doesn't drag it off to one side. */
function middle(rings) {
  let [a, x, y] = [0, 0, 0];
  const [ox, oy] = rings[0][0];
  for (const r of rings) for (let i = 0; i < r.length - 1; i++) {
    const [x1, y1, x2, y2] = [r[i][0] - ox, r[i][1] - oy, r[i + 1][0] - ox, r[i + 1][1] - oy];
    const c = x1 * y2 - x2 * y1;
    a += c; x += (x1 + x2) * c; y += (y1 + y2) * c;
  }
  return a ? { lat: oy + y / (3 * a), lon: ox + x / (3 * a) } : null;
}

/** "Promontory - Dye Canyon Course" and "Promontory - The Hills Course" are one place to visit. */
export function utah(geo, out) {
  const places = new Map();
  for (const f of geo.features) {
    const p = f.properties, key = `${(p.NAME ?? "").split(" - ")[0].trim()}|${p.City}`;
    places.set(key, [...(places.get(key) ?? []), f]);
  }
  return [...places.values()].flatMap((all) => {
    const p = all[0].properties, g = all[0].geometry;
    const at0 = g && middle(g.type === "MultiPolygon" ? g.coordinates.flat() : g.coordinates);
    if (!p.NAME || !at0) return out("no name or place");
    const holes = all.map((f) => f.properties.Holes);
    return [row("utah_ugrc", all.length > 1 ? p.NAME.split(" - ")[0].trim() : p.NAME.trim(), { name: all.length > 1 ? p.NAME.split(" - ")[0].trim() : p.NAME.trim(), country_code: "US", latitude: at(at0.lat), longitude: at(at0.lon), locality: p.City, region: "Utah", holes_total: holes.every((h) => Number.isInteger(h) && h > 0) ? holes.reduce((a, b) => a + b, 0) : null })];
  });
}

const PRACTICE = /driving range|golf range|academy|pitch (&|and) putt/i;
export function bc(geo, out) {
  return geo.features.flatMap(({ properties: p }) => {
    if (!p.FACILITY_NAME || p.LATITUDE == null || p.LONGITUDE == null) return out("no name or place");
    if (PRACTICE.test(p.FACILITY_NAME) && !/golf course/i.test(p.FACILITY_NAME)) return out("only for practice");
    return [row("geobc", p.SOURCE_DATA_ID, { name: p.FACILITY_NAME.trim(), country_code: "CA", latitude: at(p.LATITUDE), longitude: at(p.LONGITUDE), address: p.STREET_ADDRESS, locality: p.LOCALITY, region: "British Columbia", website: website(p.WEBSITE_URL) })];
  });
}

const GOLF_MX = /golf|campestre|country|club/i;
// Offices, workshops and shops are listed as businesses of their own, often on the same land.
const NOT_MX = /oficina|taller|bodega|planta de|operadora|administradora|asociaci|academi|restaurante|p[aá]del|podel|casas? club|ventas/i;
const BARE_MX = /^(club|campos?|country)( de| del)?( golf| club)?$/i;
export function mexico(rows, out) {
  const kept = [];
  for (const r of rows) {
    const name = tidy((r.nom_estab ?? "").replace(/\s+S\.? ?A\.? ?DE ?C\.? ?V\.?$/i, "")), lat = Number(r.latitud), lon = Number(r.longitud);
    if (r.codigo_act !== "713910" || !GOLF_MX.test(name) || NOT_MX.test(name)) { out("an office, workshop or something else on the site"); continue; }
    if (BARE_MX.test(name)) { out("only called golf club"); continue; }
    if (!r.latitud || !Number.isFinite(lat) || !Number.isFinite(lon)) { out("no name or place"); continue; }
    if (kept.some((k) => distanceM(k, { lat, lon }) < 3000 && matchPlaces({ name, lat, lon }, k).verdict === "same")) { out("listed twice"); continue; }
    const street = /^(ninguno|otro)$/i.test(r.nom_vial ?? "") ? null : [tidy(r.nom_vial), r.numero_ext].filter(Boolean).join(" ");
    const www = (r.www ?? "").toLowerCase();
    kept.push({ name, lat, lon, row: row("denue", r.clee, { name, country_code: "MX", latitude: at(lat), longitude: at(lon), address: street, locality: r.localidad?.trim(), region: r.entidad, postcode: r.cod_postal, website: /\.[a-z]{2,}$/.test(www) && !/^www\.[^.]+$/.test(www) ? website(`https://${www.replace(/^https?:\/\//, "")}`) : null }) });
  }
  return kept.map((k) => k.row);
}

/** "12 Hole Course - Public, 9 Hole Course - Public" is 21 holes. */
export function victoria(rows, out) {
  return rows.flatMap((r) => {
    const [lat, lon] = [Number(r.Latitude), Number(r.Longitude)];
    if (r["Sports Played"] !== "Golf") return out("another sport");
    if (!r["Facility Name"] || !r.Latitude || !Number.isFinite(lat) || !Number.isFinite(lon)) return out("no name or place");
    if (lat < -39.3 || lat > -33.9 || lon < 140.9 || lon > 150.1) return out("a place that isn't in Victoria");
    const holes = [...(r["Field/Surface Type"] ?? "").matchAll(/(\d+) Hole Course/g)].map((m) => Number(m[1]));
    const num = r["Street #"], street = [num, r["Street Name"], r["Street Type"]].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    return [{ ...row("vic_srv", r["Facility ID"], { name: r["Facility Name"].trim(), country_code: "AU", latitude: at(lat), longitude: at(lon), address: street, locality: tidy(r["Suburb/Town"]), region: "Victoria", postcode: r.Pcode, holes_total: holes.length ? holes.reduce((a, b) => a + b, 0) : null }), only_known: true }];
  });
}

const NOT_QC = /disque|disc golf|mini[- ]?(putt|golf)/i;
export function quebec(rows, out) {
  return rows.flatMap((r) => {
    const name = tidy(r.NomEtablissement).replace(/\s*\/\s*Golf$/i, ""), lat = Number(r.Latitude), lon = Number(r.Longitude);
    if (r.TypeEtablissement !== "Golf") return out("not a golf course");
    if (NOT_QC.test(name)) return out("disc golf or mini golf");
    if (!name || !r.Latitude?.trim() || !Number.isFinite(lat) || !Number.isFinite(lon)) return out("no name or place");
    const code = (r.CodePostal ?? "").replace(/\s/g, "").toUpperCase();
    return [row("quebec_tourism", r.IdentifiantUnique, { name, country_code: "CA", latitude: at(lat), longitude: at(lon), address: r.NumeroVoie?.trim(), locality: r.Municipalite?.trim(), region: "Québec", postcode: /^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(code) ? `${code.slice(0, 3)} ${code.slice(3)}` : null, phone: phone(r.TelephonePrincipal, "CA"), website: website(r.SiteInternet) })];
  });
}

export function basque(rows, out) {
  return rows.flatMap((r) => {
    const lat = Number(r.latwgs84), lon = Number(r.lonwgs84);
    // A page about golf in the region sits among the courses. It has no town or phone.
    if (r.sportType !== "Campo de golf" || !r.municipality || !r.phone) return out("not a golf course");
    if (!r.documentName || !r.latwgs84 || !Number.isFinite(lat) || !Number.isFinite(lon)) return out("no name or place");
    return [row("euskadi", /(\d+)_openData\.xml$/.exec(r.dataXML ?? "")?.[1] ?? r.documentName, { name: r.documentName.trim(), country_code: "ES", latitude: at(lat), longitude: at(lon), address: r.address?.trim(), locality: r.municipality.trim(), region: r.territory, postcode: r.postalCode, phone: phone(r.phone, "ES"), website: website(r.web) })];
  });
}

/** The register counts every tennis club with a putting green, so only places with golf in the name are taken. */
export function catalonia(rows, out) {
  return rows.flatMap((r) => {
    const raw = (r.instal_laci ?? "").replace(/\s*\(P$/, "").trim(), lat = Number(r.latitud), lon = Number(r.longitud);
    if (/fora de servei/i.test(raw)) return out("closed");
    if (!/\bgolf\b|p\s*&\s*p\b|pitch\s*(&|and|i)\s*putt/i.test(raw) || /mini-?golf|piscin/i.test(raw)) return out("not a golf course");
    if (!r.latitud || !r.longitud || !Number.isFinite(lat) || !Number.isFinite(lon)) return out("no name or place");
    const town = (r.municipi ?? "").replace(/^(.+), (el|la|els|les|l')$/i, (_, a, b) => (b === "l'" ? `L'${a}` : `${b[0].toUpperCase()}${b.slice(1)} ${a}`));
    return [row("ceec", r.ref_ins, { name: tidy(raw).replace(/p\s?&\s?p\b/gi, "P&P").replace(/pitch\s*(?:&|and)\s*putt/gi, "Pitch & Putt").replace(/\b(pga|hcp)\b/gi, (w) => w.toUpperCase()), country_code: "ES", latitude: at(lat), longitude: at(lon), locality: town, region: "Catalonia" })];
  });
}

export function openFile(which, raw, day, known = []) {
  const left = {};
  const out = (why) => { left[why] = (left[why] ?? 0) + 1; return []; };
  const rows = { france, finland, wikidata, utah, bc, mexico, victoria, quebec, basque, catalonia }[which](raw, out, known);
  const source = { ...SOURCES[which], date_checked: day };
  return { file: { hub_file: 1, title: TITLE[which], sources: [source], venues: [{ source: source.name, title: TITLE[which], url: URLS[which], fetched_at: `${day}T00:00:00Z`, rows }] }, left };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [which, src, dst, day, venues] = process.argv.slice(2);
  if (!SOURCES[which] || !/^\d{4}-\d\d-\d\d$/.test(day ?? "")) throw new Error(`Usage: open-file.mjs ${Object.keys(SOURCES).join("|")} <in> <out> <day> [venues.jsonl]`);
  const known = venues ? choose(readFileSync(venues, "utf8").trim().split("\n").map((l) => JSON.parse(l))).kept : [];
  const { file, left } = openFile(which, JSON.parse(readFileSync(src, "utf8")), day, known);
  writeFileSync(dst, JSON.stringify(file));
  const rows = file.venues[0].rows;
  const has = (f) => rows.filter((r) => f in r.values).length;
  console.log(`${which}: ${rows.length} venues. Holes ${has("holes_total")}, opened ${has("opened_year")}, designer ${has("designer")}, website ${has("website")}. Left out:`, left);
}
