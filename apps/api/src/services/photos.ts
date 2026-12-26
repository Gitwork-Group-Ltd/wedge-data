/**
 * Pictures of a venue that are free to use: photos from Wikimedia Commons, and aerial photos that some
 * governments publish. The hub keeps where a picture is, who took it and its licence, not the picture.
 */
import type { SqlDb } from "../lib/db.js";
import { notFound } from "../lib/errors.js";
import { nowIso, uuidv7 } from "../lib/ids.js";
import { problem } from "../lib/problems.js";
import { AuditRepo } from "../repo/audit.js";
import { get } from "./fetcher.js";

export interface Picture { id: string | null; kind: "photo" | "aerial"; url: string; title: string; credit: string; licence: string; licence_url: string | null; page_url: string | null }

const COMMONS = "Wikimedia Commons";
const CC_BY = "https://creativecommons.org/licenses/by/4.0/";
type Box = [west: number, south: number, east: number, north: number];
const wms = (base: string, layer: string) => ([w, s, e, n]: Box) => `${base}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${layer}&STYLES=&CRS=EPSG:4326&BBOX=${s},${w},${n},${e}&WIDTH=960&HEIGHT=600&FORMAT=image/jpeg`;

/** Country by country. `source` is the name it has to be approved under on the Sources page. `inside` leaves out far-off territories it doesn't cover. */
const AERIAL: Record<string, { source: string; credit: string; licence: string; licence_url: string | null; inside: Box; url: (b: Box) => string }> = {
  US: { source: "USGS aerial photos", credit: "USGS, USDA, The National Map", licence: "Public domain", licence_url: null, inside: [-125, 24.4, -66.8, 49.4], url: ([w, s, e, n]) => `https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage?bbox=${w},${s},${e},${n}&bboxSR=4326&imageSR=3857&size=960,600&format=jpg&f=image` },
  FR: { source: "IGN aerial photos (France)", credit: "IGN, Géoplateforme", licence: "Licence Ouverte 2.0", licence_url: "https://www.etalab.gouv.fr/licence-ouverte-open-licence/", inside: [-5.3, 41.2, 9.7, 51.2], url: wms("https://data.geopf.fr/wms-r/wms", "ORTHOIMAGERY.ORTHOPHOTOS") },
  NL: { source: "PDOK aerial photos (Netherlands)", credit: "Beeldmateriaal Nederland, PDOK", licence: "CC BY 4.0", licence_url: CC_BY, inside: [3.2, 50.7, 7.3, 53.6], url: wms("https://service.pdok.nl/hwh/luchtfotorgb/wms/v1_0", "Actueel_orthoHR") },
  ES: { source: "PNOA aerial photos (Spain)", credit: "PNOA, Instituto Geográfico Nacional", licence: "CC BY 4.0", licence_url: CC_BY, inside: [-18.3, 27.5, 4.4, 43.9], url: wms("https://www.ign.es/wms-inspire/pnoa-ma", "OI.OrthoimageCoverage") },
  CH: { source: "swisstopo aerial photos (Switzerland)", credit: "swisstopo", licence: "Open government data, credit required", licence_url: "https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices", inside: [5.9, 45.8, 10.5, 47.9], url: wms("https://wms.geo.admin.ch/", "ch.swisstopo.swissimage-product") },
};

const approved = async (db: SqlDb, names: string[]) => new Set((await db.all<{ name: string }>("SELECT name FROM sources WHERE review_status = 'approved' AND name IN (SELECT value FROM json_each(?))", [JSON.stringify(names)])).map((s) => s.name));

/** Countries whose aerial photos a person has approved, for counting: [code, west, south, east, north]. */
export async function aerialCountries(db: SqlDb): Promise<[string, ...Box][]> {
  const ok = await approved(db, Object.values(AERIAL).map((a) => a.source));
  return Object.entries(AERIAL).filter(([, a]) => ok.has(a.source)).map(([code, a]) => [code, ...a.inside]);
}

/** A picture from above, about 1.5 km across, centred on the venue. */
export function aerial(v: { country_code: string | null; latitude: number | null; longitude: number | null }, countries: string[]): Picture | null {
  const a = v.country_code && countries.includes(v.country_code) ? AERIAL[v.country_code] : undefined;
  if (!a || v.latitude === null || v.longitude === null) return null;
  const [w, s, e, n] = a.inside, [x, y] = [v.longitude, v.latitude];
  if (x < w || x > e || y < s || y > n) return null;
  const up = 0.0042, along = (up * 1.6) / Math.cos((y * Math.PI) / 180), at = (d: number) => Number(d.toFixed(5));
  return { id: null, kind: "aerial", url: a.url([at(x - along), at(y - up), at(x + along), at(y + up)]), title: "From above", credit: a.credit, licence: a.licence, licence_url: a.licence_url, page_url: null };
}

export async function picturesOf(db: SqlDb, id: string): Promise<Picture[]> {
  const v = await db.first<{ country_code: string | null; latitude: number | null; longitude: number | null }>("SELECT country_code, latitude, longitude FROM venues WHERE id = ?", [id]);
  if (!v) return [];
  const [photos, countries] = await Promise.all([
    db.all<{ id: string; url: string; title: string; author: string | null; licence: string; licence_url: string | null; page_url: string }>(
      "SELECT p.id, p.url, p.title, p.author, p.licence, p.licence_url, p.page_url FROM venue_photos p JOIN sources s ON s.id = p.source_id WHERE p.venue_id = ? AND p.hidden_by IS NULL AND s.review_status = 'approved' ORDER BY p.id LIMIT 6", [id]),
    aerialCountries(db),
  ]);
  const above = aerial(v, countries.map(([code]) => code));
  return [...photos.map(({ author, ...p }): Picture => ({ kind: "photo", ...p, credit: author ?? "Unknown" })), ...(above ? [above] : [])];
}

export async function hidePhoto(db: SqlDb, by: string, id: string) {
  const { changes } = await db.run("UPDATE venue_photos SET hidden_by = ? WHERE id = ? AND hidden_by IS NULL", [by, id]);
  if (!changes) throw notFound("Photo not found");
  await new AuditRepo(db).log(by, "photo.hidden", "venue_photo", id, {});
}

interface Page { title: string; categories?: { title: string }[]; imageinfo?: { mime: string; width: number; height: number; thumburl?: string; descriptionurl: string; extmetadata?: Record<string, { value: string } | undefined> }[] }
const plain = (s: string | undefined) => (s ?? "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
/** Licences that let anyone use a picture, businesses included, if they give credit. */
const FREE = /^(public domain|pdm|cc0|cc by(-sa)? \d)/i;
const web = (u: string | undefined) => (u && /^https?:\/\//.test(u) ? u : null);

/** The photos near a venue that say they're of golf and that anyone may use. The best three. */
export function choosePhotos(pages: Page[], name: string) {
  const words = name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3 && !/^(golf|club|course|links|country|resort|park)$/.test(w));
  return pages.flatMap((p) => {
    const i = p.imageinfo?.[0], m = i?.extmetadata ?? {}, title = p.title.replace(/^File:/, "").replace(/\.\w+$/, "");
    const about = `${title} ${(p.categories ?? []).map((c) => c.title).join(" ")}`.toLowerCase();
    if (!i?.thumburl || !/^image\/(jpeg|png|webp)$/.test(i.mime) || i.width < 640 || !/golf|\blinks\b/.test(about) || /\b(map|plan|logo|sign|crest|scorecard|train|bus|railway)\b/.test(about)) return [];
    const licence = plain(m.LicenseShortName?.value);
    if (!FREE.test(licence) || plain(m.Restrictions?.value)) return [];
    if (!/^https:\/\/(upload|commons)\.wikimedia\.org\//.test(i.thumburl)) return [];
    const score = words.filter((w) => about.includes(w)).length * 2 + (/\b(hole|green|fairway|course|tee|links)\b/.test(title.toLowerCase()) ? 2 : 0) + (i.width > i.height ? 1 : 0);
    return [{ score, title: title.slice(0, 200), url: i.thumburl, page_url: i.descriptionurl, author: plain(m.Artist?.value).slice(0, 200) || null, licence: licence.slice(0, 60), licence_url: web(m.LicenseUrl?.value) }];
  }).sort((a, b) => b.score - a.score).slice(0, 3);
}

const CURSOR = "photos:venues";

/** Looks for photos of the next few venues. Each is looked at once. Stops for an hour if Commons says to slow down. */
export async function findPhotos(db: SqlDb, take = 5): Promise<number> {
  const source = await db.first<{ id: string }>("SELECT id FROM sources WHERE name = ? AND review_status = 'approved' AND can_store = 1", [COMMONS]);
  if (!source) return 0;
  const kept = await db.first<{ json: string }>("SELECT json FROM kept_answers WHERE k = ?", [CURSOR]);
  let { after, wait } = kept ? (JSON.parse(kept.json) as { after: string; wait: number }) : { after: "", wait: 0 };
  if (Date.now() < wait) return 0;
  const next = await db.all<{ id: string; name: string; latitude: number; longitude: number }>("SELECT id, name, latitude, longitude FROM venues WHERE id > ? AND status = 'published' AND name IS NOT NULL AND latitude IS NOT NULL AND longitude IS NOT NULL ORDER BY id LIMIT ?", [after, take]);
  if (!next.length) return 0;
  const found: unknown[] = [];
  for (const v of next) {
    const q = new URLSearchParams({ action: "query", format: "json", formatversion: "2", maxlag: "5", generator: "geosearch", ggscoord: `${v.latitude}|${v.longitude}`, ggsradius: "800", ggslimit: "40", ggsnamespace: "6", prop: "imageinfo|categories", cllimit: "500", clshow: "!hidden", iiprop: "url|mime|size|extmetadata", iiextmetadatafilter: "LicenseShortName|LicenseUrl|Artist|Restrictions", iiurlwidth: "960" });
    try {
      const res = await get(`https://commons.wikimedia.org/w/api.php?${q}`, { accept: "application/json" });
      if (typeof res === "string" || !res.ok) throw new Error(typeof res === "string" ? res : `Commons said ${res.status}`);
      const said = (await res.json()) as { query?: { pages?: Page[] }; error?: unknown };
      if (said.error) throw new Error("Commons is busy");
      found.push(...choosePhotos(said.query?.pages ?? [], v.name).map(({ score: _, ...p }) => ({ id: uuidv7(), venue_id: v.id, ...p })));
      after = v.id;
    } catch (e) { problem("photos", "Stopped for an hour", e); wait = Date.now() + 3_600_000; break; }
  }
  const now = nowIso(), g = (k: string) => `json_extract(value,'$.${k}')`;
  await db.batch([
    { sql: `INSERT OR IGNORE INTO venue_photos (id, venue_id, source_id, url, page_url, title, author, licence, licence_url, found_at) SELECT ${g("id")}, ${g("venue_id")}, ?1, ${["url", "page_url", "title", "author", "licence", "licence_url"].map(g).join(", ")}, ?2 FROM json_each(?3)`, params: [source.id, now, JSON.stringify(found)] },
    { sql: "INSERT INTO kept_answers (k, json, at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET json = excluded.json, at = excluded.at", params: [CURSOR, JSON.stringify({ after, wait }), now] },
  ]);
  return found.length;
}
