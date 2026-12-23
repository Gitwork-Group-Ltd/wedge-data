/** Shared by the bulk loaders: country names to codes, encoded lines, and SQL that fits D1's limits. */
import { writeFileSync } from "node:fs";

const names = new Intl.DisplayNames(["en"], { type: "region" });
const CODES = new Map();
for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) {
  const code = String.fromCharCode(a, b);
  const n = names.of(code);
  // Skip retired codes, which share a name with the current one (UK, for example).
  if (n && n !== code && !["UK", "EU", "EZ", "UN", "XA", "XB", "QO", "ZZ", "DD", "SU", "YU", "TP", "BU", "ZR", "FX", "NT", "CS", "AN"].includes(code)) CODES.set(n.toLowerCase(), code);
}
const ALIAS = { usa: "US", "united states of america": "US", uk: "GB", england: "GB", scotland: "GB", wales: "GB", "northern ireland": "GB", "republic of ireland": "IE", uae: "AE", "czech republic": "CZ", turkey: "TR", "ivory coast": "CI", "cote d'ivoire": "CI", macau: "MO", "hong kong": "HK", burma: "MM", myanmar: "MM", swaziland: "SZ", macedonia: "MK", "north macedonia": "MK", "bosnia and herzegovina": "BA", "trinidad and tobago": "TT", "antigua and barbuda": "AG", "saint lucia": "LC", "saint kitts and nevis": "KN", "saint vincent and the grenadines": "VC", "sao tome and principe": "ST", "democratic republic of the congo": "CD", congo: "CG", palestine: "PS", "turks and caicos islands": "TC", "us virgin islands": "VI", "u.s. virgin islands": "VI", "british virgin islands": "VG", "st. lucia": "LC", "st. martin": "MF", "sint maarten": "SX", reunion: "RE", curacao: "CW", "faroe islands": "FO", brunei: "BN", "cape verde": "CV" };
export function countryCode(...given) {
  for (const g of given) {
    const k = String(g ?? "").trim().toLowerCase();
    if (k && (ALIAS[k] ?? CODES.get(k))) return ALIAS[k] ?? CODES.get(k);
  }
  return null;
}

/** Undo the encoded line format: [[lat, lon], ...]. */
export function decodeLine(s) {
  const out = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => { let b, shift = 0, v = 0; do { b = s.charCodeAt(i++) - 63; v |= (b & 31) << shift; shift += 5; } while (b >= 32); return v & 1 ? ~(v >> 1) : v >> 1; };
  while (i < s.length) { lat += next(); lon += next(); out.push([lat / 1e5, lon / 1e5]); }
  return out;
}

export function inside([lat, lon], ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ya, xa] = ring[i], [yb, xb] = ring[j];
    if (ya > lat !== yb > lat && lon < ((xb - xa) * (lat - ya)) / (yb - ya) + xa) hit = !hit;
  }
  return hit;
}

/** Venues by quarter-degree square, so finding the near ones is quick. */
export function grid(rows) {
  const cells = new Map();
  const key = (a, b) => `${a},${b}`;
  for (const r of rows) if (r.lat != null && r.lon != null) { const k = key(Math.floor(r.lat * 4), Math.floor(r.lon * 4)); cells.set(k, [...(cells.get(k) ?? []), r]); }
  return (lat, lon) => { const a = Math.floor(lat * 4), b = Math.floor(lon * 4); return [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => cells.get(key(a + x, b + y)) ?? [])); };
}

const lit = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("\0", "").replaceAll("'", "''")}'`);
/** Files of upserts. Each statement stays under D1's 100 KB, each file under about 4 MB. */
export function writeSql(prefix, table, cols, rows) {
  const files = [];
  let file = "", stmt = "";
  const head = `INSERT OR REPLACE INTO ${table} (${cols.join(",")}) VALUES\n`;
  const endStmt = () => { if (stmt) { file += `${head}${stmt};\n`; stmt = ""; } };
  const endFile = () => { endStmt(); if (file) { const f = `${prefix}-${String(files.length + 1).padStart(3, "0")}.sql`; writeFileSync(f, file, { mode: 0o600 }); files.push(f); file = ""; } };
  const skipped = [];
  for (const r of rows) {
    const v = `(${cols.map((c) => lit(r[c])).join(",")})`;
    if (Buffer.byteLength(v) > 95000) { skipped.push(r.id); continue; }
    if (Buffer.byteLength(stmt) + Buffer.byteLength(v) > 95000) endStmt();
    if (file.length > 4e6) endFile();
    stmt += (stmt ? ",\n" : "") + v;
  }
  endFile();
  return { files, skipped };
}
