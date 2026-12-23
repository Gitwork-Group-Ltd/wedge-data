/**
 * Works out what an address returns and turns its records into ours. Pure functions, used by the
 * Worker when it imports and by the browser when it previews, so what you see is what gets sent.
 */
import { checkFieldValue, FIELDS } from "./fields.js";

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };
export type Pick = { from: string } | { is: string | number };
export interface NextPage { how: "none" | "link" | "cursor" | "page"; at?: string; param?: string }
export interface Mapping {
  entity: "venue";
  /** Where the list sits in the answer. Empty means the answer is the list. */
  list: string;
  /** Their id for each record, which is how a later run recognises it. */
  id: string;
  system: string;
  fields: Record<string, Pick>;
  next: NextPage;
}
export interface Shape {
  kind: "records" | "endpoints" | "feed" | "page" | "unknown";
  format: "json" | "geojson" | "csv" | "openapi" | "xml" | "html" | "other";
  detail: string;
  list: string;
  count: number;
  sample: Obj[];
  fields: { path: string; example: string }[];
  next: NextPage;
  endpoints: { url: string; summary: string }[];
}
export interface MappedRow { id: { system: string; value: string }; values: Record<string, string | number> }

const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Reads "a.b.0" out of a record. Own properties only. */
export function at(o: Json | undefined, path: string): Json | undefined {
  let v: Json | undefined = o;
  for (const k of path ? path.split(".") : []) {
    if (Array.isArray(v)) v = v[Number(k)];
    else if (isObj(v) && Object.hasOwn(v, k)) v = v[k];
    else return undefined;
  }
  return v;
}

/** Every simple value in a record, by path. */
export function leaves(o: Json, prefix = "", depth = 0, out: Record<string, string | number | boolean> = {}) {
  if (Object.keys(out).length >= 120) return out;
  if (o !== null && typeof o !== "object") { if (prefix) out[prefix] = o; }
  else if (depth < 5 && o) {
    const entries = Array.isArray(o) ? o.slice(0, 3).map((v, i) => [String(i), v] as const) : Object.entries(o);
    for (const [k, v] of entries) if (!k.includes(".")) leaves(v, prefix ? `${prefix}.${k}` : k, depth + 1, out);
  }
  return out;
}

export function parseCsv(text: string): Obj[] {
  const first = text.slice(0, text.indexOf("\n") + 1 || text.length);
  const sep = [",", ";", "\t", "|"].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, "")); rows.push(row); }
  const head = (rows.shift() ?? []).map((h, i) => h.trim().replaceAll(".", "_") || `column_${i + 1}`);
  return rows.filter((r) => r.some((c) => c.trim())).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]?.trim() || null])));
}

/** The answer as data, whatever it was written in. Null when it isn't data. */
export function readBody(text: string, type: string): { format: Shape["format"]; body: Json } | null {
  const t = text.trimStart();
  if (t.startsWith("{") || t.startsWith("[")) {
    try {
      const body = JSON.parse(text) as Json;
      if (isObj(body) && (typeof body.openapi === "string" || typeof body.swagger === "string") && isObj(body.paths)) return { format: "openapi", body };
      return { format: isObj(body) && body.type === "FeatureCollection" ? "geojson" : "json", body };
    } catch { return null; }
  }
  if (t.startsWith("<")) return null;
  const line = t.slice(0, t.indexOf("\n") + 1);
  if (/csv|tab-separated/.test(type) || (line && line.length < 5000 && /[,;\t|]/.test(line) && t.split("\n", 3).length >= 2)) return { format: "csv", body: parseCsv(text) };
  return null;
}

/** The biggest list of records in the answer. */
function findList(body: Json): { path: string; rows: Obj[] } | null {
  let best: { path: string; rows: Obj[] } | null = null;
  const look = (v: Json, path: string, depth: number) => {
    if (Array.isArray(v)) {
      const rows = v.filter(isObj);
      if (rows.length && rows.length >= v.length / 2 && rows.length > (best?.rows.length ?? 0)) best = { path, rows };
      return;
    }
    if (isObj(v) && depth < 4) for (const [k, x] of Object.entries(v)) if (!k.includes(".")) look(x, path ? `${path}.${k}` : k, depth + 1);
  };
  look(body, "", 0);
  return best;
}

/** How to reach the next page, if the answer says there is one. */
function findNext(body: Json, url: string): NextPage {
  if (!isObj(body)) return { how: "none" };
  const flat = leaves(body);
  for (const [path, v] of Object.entries(flat)) {
    const last = squash(path);
    if (typeof v !== "string" || !v) continue;
    if (/(^|links|paging|pagination|meta)next(url|link|href|page|pageurl)?$/.test(last) && /^(https:\/\/|\/|\?)/.test(v)) return { how: "link", at: path };
    if (/(next|end)cursor$|nextpagetoken$|nexttoken$/.test(last)) return { how: "cursor", at: path, param: /token/.test(last) ? "page_token" : "cursor" };
  }
  const asked = new URL(url).searchParams;
  const param = ["page", "pageNumber", "page_number", "p"].find((p) => asked.has(p));
  if (param || Object.keys(flat).some((p) => /(totalpages|pagecount|numpages|lastpage|currentpage)$/.test(squash(p)))) return { how: "page", param: param ?? "page" };
  return { how: "none" };
}

export function shapeOf(text: string, type: string, url: string): Shape {
  const base = { list: "", count: 0, sample: [], fields: [], next: { how: "none" } as NextPage, endpoints: [] };
  const read = readBody(text, type);
  if (!read) {
    const t = text.trimStart().slice(0, 600);
    if (/<(rss|feed|rdf:RDF)[\s>]/i.test(t)) return { ...base, kind: "feed", format: "xml", detail: "An RSS or Atom feed. The agent reads each new entry." };
    if (/<(!doctype html|html|head|body)[\s>]/i.test(t) || /html/.test(type)) return { ...base, kind: "page", format: "html", detail: "A web page. The agent reads it and quotes what it finds." };
    return { ...base, kind: "unknown", format: "other", detail: "Not a format the hub can read. It takes JSON, GeoJSON, CSV, RSS and web pages." };
  }
  if (read.format === "openapi") {
    const spec = read.body as Obj;
    const server = Array.isArray(spec.servers) && isObj(spec.servers[0]!) && typeof spec.servers[0].url === "string" ? spec.servers[0].url : typeof spec.basePath === "string" ? spec.basePath : "";
    const endpoints = Object.entries(spec.paths as Obj).flatMap(([path, ops]) => {
      if (path.includes("{") || !isObj(ops) || !isObj(ops.get!)) return [];
      try { return [{ url: new URL(server.replace(/\/$/, "") + path, url).href, summary: String(ops.get.summary ?? ops.get.operationId ?? path).slice(0, 120) }]; } catch { return []; }
    }).slice(0, 200);
    return { ...base, kind: "endpoints", format: "openapi", detail: `An API description with ${endpoints.length} ${endpoints.length === 1 ? "address" : "addresses"} that can be read. Choose one.`, endpoints };
  }
  const found = findList(read.body);
  if (!found) return { ...base, kind: "unknown", format: read.format, detail: "It answered, but there's no list of records in it. Try the address that returns a list." };
  const sample = found.rows.slice(0, 20);
  const seen = new Map<string, string>();
  for (const r of sample) for (const [path, v] of Object.entries(leaves(r))) if (!seen.get(path)) seen.set(path, String(v).slice(0, 80));
  const next = findNext(read.body, url);
  return {
    ...base, kind: "records", format: read.format, list: found.path, count: found.rows.length, sample, next,
    detail: `${found.rows.length.toLocaleString("en-GB")} ${found.rows.length === 1 ? "record" : "records"}${next.how === "none" ? "" : ", with more pages after it"}`,
    fields: [...seen].map(([path, example]) => ({ path, example })),
  };
}

const WORDS: Record<string, string[]> = {
  name: ["name", "clubname", "venuename", "facilityname", "golfclubname", "sitename", "coursename", "title", "displayname"],
  country_code: ["countrycode", "countryiso", "iso2", "countryiso2", "country", "countryname", "nation"],
  region: ["region", "county", "state", "province", "stateprovince", "administrativearea"],
  address: ["address", "streetaddress", "address1", "addressline1", "street", "formattedaddress"],
  locality: ["locality", "city", "town", "municipality", "posttown"],
  postcode: ["postcode", "postalcode", "zip", "zipcode"],
  latitude: ["latitude", "lat", "y"],
  longitude: ["longitude", "lng", "lon", "long", "x"],
  website: ["website", "web", "websiteurl", "homepage", "url", "site"],
  phone: ["phone", "telephone", "phonenumber", "tel", "contactphone"],
};
const IDS = ["id", "uuid", "guid", "clubid", "venueid", "facilityid", "courseid", "externalid", "slug", "code", "ref", "reference", "key"];

/** A first guess at which of their fields is which of ours. A person checks it. */
export function suggest(shape: Shape, system: string): Mapping {
  const flat = shape.sample.map((r) => leaves(r));
  const paths = shape.fields.map((f) => f.path);
  const used = new Set<string>();
  const find = (words: string[], ok: (v: string | number | boolean) => boolean) => {
    for (const w of words) {
      const hit = paths.filter((p) => !used.has(p) && (squash(p.split(".").at(-1)!) === w || squash(p) === w)).sort((a, b) => a.split(".").length - b.split(".").length)
        .find((p) => flat.some((r) => r[p] !== undefined && ok(r[p]!)));
      if (hit) { used.add(hit); return hit; }
    }
    return null;
  };
  const num = (limit: number) => (v: string | number | boolean) => v !== "" && typeof v !== "boolean" && Number.isFinite(Number(v)) && Math.abs(Number(v)) <= limit;
  const id = find(IDS, (v) => typeof v !== "boolean" && String(v).length > 0 && String(v).length <= 100);
  const fields: Record<string, Pick> = {};
  for (const [field, words] of Object.entries(WORDS)) {
    const hit = find(words, field === "latitude" ? num(90) : field === "longitude" ? num(180) : field === "website" ? (v) => /\w\.\w/.test(String(v)) : (v) => typeof v !== "boolean" && (field !== "name" || !num(Infinity)(v)));
    if (hit) fields[field] = { from: hit };
  }
  if (shape.format === "geojson" && !fields.latitude && flat.some((r) => typeof r["geometry.coordinates.1"] === "number")) {
    fields.longitude = { from: "geometry.coordinates.0" };
    fields.latitude = { from: "geometry.coordinates.1" };
  }
  return { entity: "venue", list: shape.list, id: id ?? "", system, fields, next: shape.next };
}

let codes: Map<string, string> | null = null;
const ALIAS: Record<string, string> = { usa: "US", unitedstatesofamerica: "US", uk: "GB", greatbritain: "GB", england: "GB", scotland: "GB", wales: "GB", northernireland: "GB", republicofireland: "IE", uae: "AE", czechrepublic: "CZ", turkey: "TR", southkorea: "KR" };
export function countryOf(v: string): string | null {
  const s = v.trim();
  if (/^[A-Za-z]{2}$/.test(s) && !/^uk$/i.test(s)) return s.toUpperCase();
  const k = squash(s);
  if (ALIAS[k]) return ALIAS[k];
  if (!codes) {
    codes = new Map();
    const names = new Intl.DisplayNames(["en"], { type: "region" });
    for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) {
      const c = String.fromCharCode(a, b);
      const n = names.of(c);
      if (n && n !== c && !["UK", "EU", "EZ", "UN", "XA", "XB", "QO", "ZZ", "DD", "SU", "YU", "TP", "BU", "ZR", "FX", "NT", "CS", "AN"].includes(c)) codes.set(squash(n), c);
    }
  }
  return codes.get(k) ?? null;
}

/** Puts one value into the form the hub keeps. Null when there's nothing usable. */
function tidy(field: string, raw: Json | undefined): string | number | null {
  if (raw === null || raw === undefined || typeof raw === "object" || typeof raw === "boolean") return null;
  const def = FIELDS.venue[field]!;
  const s = String(raw).replace(/\s+/g, " ").trim();
  if (!s) return null;
  if (def.kind === "number" || def.kind === "int") return Number.isFinite(Number(s)) ? Number(s) : null;
  if (def.kind === "country") return countryOf(s);
  if (def.kind === "url") return /^https?:\/\//i.test(s) ? s : /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(s) ? `https://${s}` : null;
  return s;
}

/** Their records as ours. A record that can't be used is counted with the reason, never patched up. */
export function applyMapping(body: Json, m: Mapping): { rows: MappedRow[]; skipped: { n: number; why: string }[]; total: number } {
  const list = at(body, m.list);
  const records = Array.isArray(list) ? list : [];
  const rows = new Map<string, MappedRow>();
  const skipped: { n: number; why: string }[] = [];
  records.forEach((r, i) => {
    const skip = (why: string) => { skipped.push({ n: i + 1, why }); };
    const id = at(r, m.id);
    if (!m.id || (typeof id !== "string" && typeof id !== "number") || id === "" || String(id).length > 100) return skip("no id");
    const values: MappedRow["values"] = {};
    for (const [field, pick] of Object.entries(m.fields)) {
      if (!Object.hasOwn(FIELDS.venue, field)) continue;
      const v = tidy(field, "is" in pick ? pick.is : at(r, pick.from));
      if (v !== null && checkFieldValue("venue", field, v, null).ok) values[field] = v;
    }
    if (values.latitude === 0 && values.longitude === 0) return skip("no location");
    for (const [need, why] of [["name", "no name"], ["country_code", "no country"], ["latitude", "no location"], ["longitude", "no location"]] as const) if (values[need] === undefined) return skip(why);
    rows.set(String(id), { id: { system: m.system, value: String(id) }, values });
  });
  return { rows: [...rows.values()], skipped, total: records.length };
}

/** The address of the next page, or null at the end. Always on the same site. */
export function nextUrl(body: Json, m: Mapping, url: string, page: number, got: number): string | null {
  if (m.next.how === "none" || got === 0) return null;
  let next: URL;
  try {
    if (m.next.how === "page") { next = new URL(url); next.searchParams.set(m.next.param ?? "page", String(page + 1)); }
    else {
      const v = at(body, m.next.at ?? "");
      if ((typeof v !== "string" && typeof v !== "number") || v === "") return null;
      if (m.next.how === "link") next = new URL(String(v), url);
      else { next = new URL(url); next.searchParams.set(m.next.param ?? "cursor", String(v)); }
    }
  } catch { return null; }
  return next.protocol === "https:" && next.host === new URL(url).host && next.href !== url ? next.href : null;
}

/** Reads a mapping someone sent us. Null when it isn't one. */
export function checkMapping(v: unknown): Mapping | null {
  if (!isObj(v)) return null;
  const text = (x: unknown, max: number) => typeof x === "string" && x.length <= max;
  if (v.entity !== "venue" || !text(v.list, 200) || !text(v.id, 200) || !v.id || typeof v.system !== "string" || !/^[a-z][a-z0-9_]{1,30}$/.test(v.system) || !isObj(v.fields!) || !isObj(v.next!)) return null;
  const fields: Record<string, Pick> = {};
  for (const [k, p] of Object.entries(v.fields)) {
    if (!Object.hasOwn(FIELDS.venue, k) || !isObj(p)) return null;
    if (text(p.from, 200) && p.from) fields[k] = { from: p.from as string };
    else if ((typeof p.is === "string" && p.is.length <= 200) || typeof p.is === "number") fields[k] = { is: p.is };
    else return null;
  }
  const { how, at: where, param } = v.next;
  if (!["none", "link", "cursor", "page"].includes(how as string) || (where !== undefined && !text(where, 200)) || (param !== undefined && !(typeof param === "string" && /^[\w.[\]-]{1,60}$/.test(param)))) return null;
  return { entity: "venue", list: v.list as string, id: v.id as string, system: v.system, fields, next: { how: how as NextPage["how"], ...(where ? { at: where as string } : {}), ...(param ? { param: param as string } : {}) } };
}
