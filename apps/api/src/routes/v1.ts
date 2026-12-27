/** Public read API. Approved data only, served from immutable publications. API key required. */
import { Hono, type Context } from "hono";
import { EQUIPMENT_CATEGORIES, fv, snapshotValues, type Attribution, type CourseSnapshot, type EquipmentSnapshot, type FieldMap, type RootType, type Snapshot, type VenueSnapshot } from "@hub/schema";
import { courseHandicap, playingHandicap, playsLike, scoreRound } from "@hub/scoring";
import { requireToken } from "../auth/middleware.js";
import { fixtureFilter, isInside, type AppBindings, type Env } from "../env.js";
import { jsonBody, str } from "../lib/body.js";
import { D1Adapter, type SqlDb } from "../lib/db.js";
import { badRequest, errorResponse, forbidden, notFound } from "../lib/errors.js";
import { idAt, sha256Hex, stableStringify } from "../lib/ids.js";
import { normaliseName } from "../lib/normalise.js";
import { openapi } from "../openapi.js";
import { EDITION, findGuide, GUIDE, GUIDE_NOTE } from "../content/guide.js";
import { ask } from "../services/ask.js";
import { conditionsAt } from "../services/conditions.js";
import { aboutVenue } from "../services/describe.js";
import { cardSummary } from "../services/card-summary.js";
import { whereAmI } from "../services/grounds.js";
import { placeOf, recalls, whenToPlay } from "../services/places.js";
import { picturesOf } from "../services/photos.js";
import { richnessOf } from "../services/richness.js";
import { SOURCE, tournaments, tournamentsAt } from "../services/tournaments.js";
import { indexable, lookUp } from "../services/search.js";
import { KINDS, SHORT_SQL } from "../services/organise.js";
import { csv, matchVenues, parsePoint, parseWanted, venuesNear } from "../services/lookup.js";

export const v1 = new Hono<AppBindings>();
// Set here as well as on the app, because assistants call these routes directly.
v1.onError((e, c) => errorResponse(c, e));

// The spec is public; everything else needs a read key.
v1.get("/openapi.json", (c) => c.json(openapi));
const readKey = requireToken(["read_api"]);
v1.use("*", (c, next) => (isInside(c.env) ? next() : readKey(c, next)));

/** An id that was merged into another still works: it leads to the one that stayed. Only looked at when nothing was found. */
v1.use("/venues/:id/*", leadOn);
async function leadOn(c: Context<AppBindings>, next: () => Promise<void>) {
  await next();
  if (c.res.status !== 404) return;
  const id = c.req.param("id")!, now = await new D1Adapter(c.env.CORE_DB).first<{ to: string }>("SELECT merged_into AS \"to\" FROM venues WHERE id = ? AND merged_into IS NOT NULL", [id]);
  if (now) { const u = new URL(c.req.url); c.res = c.redirect(u.pathname.replace(id, now.to) + u.search, 308); }
}

/** Fictional fixtures never leave a production API. */

async function send(c: Context<AppBindings>, body: unknown, etagSeed?: string) {
  const etag = `"${(etagSeed ?? (await sha256Hex(stableStringify(body)))).slice(0, 32)}"`;
  c.header("ETag", etag);
  c.header("Cache-Control", "private, max-age=60");
  const inm = c.req.header("if-none-match");
  if (inm && inm.split(",").map((s) => s.trim().replace(/^W\//, "")).includes(etag)) return c.body(null, 304);
  return c.json(body as object);
}

async function attributions(db: SqlDb, ...snapshots: Snapshot[]): Promise<Attribution[]> {
  const ids = [...new Set(snapshots.flatMap(snapshotValues).map((v) => v.source_id))];
  if (!ids.length) return [];
  return db.all<Attribution>(
    "SELECT id AS source_id, name, licence, attribution, terms_url FROM sources WHERE id IN (SELECT value FROM json_each(?)) ORDER BY name",
    [JSON.stringify(ids)],
  );
}

interface HeadRow {
  root_id: string;
  version: number;
  published_at: string;
  snapshot_json: string;
  snapshot_hash: string;
}

async function head(c: Context<AppBindings>, db: SqlDb, rootType: RootType, id: string) {
  const row = await db.first<HeadRow>(
    `SELECT h.root_id, p.version, p.published_at, p.snapshot_json, p.snapshot_hash FROM published_heads h JOIN publications p ON p.id = h.publication_id
     WHERE h.root_type = ? AND h.root_id = ? ${fixtureFilter(c.env, "p")}`,
    [rootType, id],
  );
  if (!row) throw notFound(`No published ${rootType} with that id`);
  return row;
}

/** Flat values for easy consumption, with full provenance alongside. */
function plain(fields: FieldMap) {
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.unit ? { value: v.value, unit: v.unit } : v.value]));
}

/** Provenance without the approver's identity. Who approved is kept in the hub, not sent to API clients. */
function provenance(fields: FieldMap) {
  return Object.fromEntries(Object.entries(fields).map(([k, { approved_by: _approver, ...rest }]) => [k, rest]));
}

v1.get("/courses", async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const q = normaliseName(c.req.query("q") ?? "");
  const country = (c.req.query("country") ?? "").toUpperCase();
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 50) || 50, 1), 200);
  const cursor = c.req.query("cursor") ?? "";
  const rows = await db.all<{ id: string; name: string | null; venue_id: string; venue_name: string | null; country_code: string | null; holes_count: number | null; par_total: number | null; version: number; published_at: string }>(
    `SELECT c.id, c.name, c.venue_id, v.name AS venue_name, v.country_code, c.holes_count, c.par_total, p.version, p.published_at
     FROM courses c JOIN venues v ON v.id = c.venue_id
     JOIN published_heads h ON h.root_type = 'course' AND h.root_id = c.id JOIN publications p ON p.id = h.publication_id
     WHERE c.status = 'published' ${fixtureFilter(c.env, "c")} AND c.id > ?
       AND (? = '' OR v.country_code = ?) AND (? = '' OR c.normalised_name LIKE ? OR v.normalised_name LIKE ?)
     ORDER BY c.id LIMIT ?`,
    [cursor, country, country, q, `%${q}%`, `%${q}%`, limit + 1],
  );
  const page = rows.slice(0, limit);
  return send(c, { data: page, next_cursor: rows.length > limit ? page[page.length - 1]!.id : null });
});

v1.get("/courses/:id", async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const row = await head(c, db, "course", c.req.param("id"));
  const s = JSON.parse(row.snapshot_json) as CourseSnapshot;
  return send(
    c,
    {
      id: s.id, venue_id: s.venue_id, version: row.version, published_at: row.published_at,
      values: plain(s.fields), provenance: provenance(s.fields),
      tee_sets: s.tee_sets.map((t) => ({ id: t.id, key: t.key, values: plain(t.fields), provenance: provenance(t.fields) })),
      attribution: await attributions(db, s),
    },
    `${row.snapshot_hash.slice(0, 28)}c${row.version}`,
  );
});

v1.get("/courses/:id/scorecard", async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const row = await head(c, db, "course", c.req.param("id"));
  const s = JSON.parse(row.snapshot_json) as CourseSnapshot;
  return send(
    c,
    {
      course_id: s.id, version: row.version, published_at: row.published_at,
      holes_count: fv(s.fields, "holes_count"),
      tee_sets: s.tee_sets.map((t) => ({
        id: t.id, key: t.key, ...plain(t.fields),
        holes: s.holes.map((h) => {
          const ht = h.tees.find((x) => x.tee_set_id === t.id);
          const length = ht?.fields.length;
          return {
            number: h.number,
            par: fv(ht?.fields, "par") ?? fv(h.fields, "par"),
            stroke_index: fv(ht?.fields, "stroke_index"),
            length: length ? { value: length.value, unit: length.unit } : null,
          };
        }),
      })).map((t) => ({ ...t, summary: cardSummary(t.holes) })),
      attribution: await attributions(db, s),
    },
    `${row.snapshot_hash.slice(0, 28)}s${row.version}`,
  );
});

v1.get("/venues", async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const q = normaliseName(c.req.query("q") ?? "");
  const country = (c.req.query("country") ?? "").toUpperCase();
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 50) || 50, 1), 200);
  const near = c.req.query("near");
  const kind = c.req.query("kind") ?? "";
  const short = kind === "short_course";
  if (kind && !short && !(KINDS as readonly string[]).includes(kind)) throw badRequest("invalid_field", `kind must be one of ${KINDS.join(", ")} or short_course`);
  if (near) {
    if (q || country || kind || c.req.query("cursor")) throw badRequest("invalid_field", "near can't be combined with q, country, kind or cursor");
    const km = Number(c.req.query("within_km") ?? 25);
    if (!(km > 0 && km <= 200)) throw badRequest("invalid_field", "within_km must be more than 0 and at most 200");
    return send(c, { data: await venuesNear(db, parsePoint(near), km, limit, fixtureFilter(c.env, "v")), next_cursor: null });
  }
  // One or two letters match the start of a name. Three or more match anywhere in it.
  const named = !q ? "" : indexable(q) ? "AND v.rowid IN (SELECT rowid FROM venues_fts WHERE venues_fts MATCH ?)" : "AND v.normalised_name >= ? AND v.normalised_name < ?";
  const rows = await db.all<{ id: string; short_course: 0 | 1 }>(
    `SELECT v.id, v.name, v.english_name, v.country_code, v.region, v.locality, v.latitude, v.longitude, s.kind, ${SHORT_SQL} AS short_course, s.part_of, p.version, p.published_at,
       (SELECT COUNT(*) FROM courses c WHERE c.venue_id = v.id AND c.status = 'published' ${fixtureFilter(c.env, "c")}) AS course_count
     FROM venues v JOIN published_heads h ON h.root_type = 'venue' AND h.root_id = v.id JOIN publications p ON p.id = h.publication_id
       LEFT JOIN venue_sorts s ON s.venue_id = v.id AND s.accepted_at IS NOT NULL
     WHERE v.status = 'published' ${fixtureFilter(c.env, "v")} AND v.id > ? AND (? = '' OR v.country_code = ?) ${named} AND ${short ? SHORT_SQL : "(? = '' OR s.kind = ?)"}
     ORDER BY v.id LIMIT ?`,
    [c.req.query("cursor") ?? "", country, country, ...(q ? (indexable(q) ? [`normalised_name : ${lookUp([q])}`] : [q, `${q}\u{10ffff}`]) : []), ...(short ? [] : [kind, kind]), limit + 1],
  );
  const page = rows.slice(0, limit).map((r) => ({ ...r, short_course: !!r.short_course }));
  return send(c, { data: page, next_cursor: rows.length > limit ? page[page.length - 1]!.id : null });
});

/** Everything about each course in one go, for loading another system. Page with next_cursor, then follow /changes. */
v1.get("/export/courses", async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 25) || 25, 1), 50);
  const rows = await db.all<HeadRow>(
    `SELECT h.root_id, p.version, p.published_at, p.snapshot_json, p.snapshot_hash FROM published_heads h JOIN publications p ON p.id = h.publication_id
     WHERE h.root_type = 'course' ${fixtureFilter(c.env, "p")} AND h.root_id > ? ORDER BY h.root_id LIMIT ?`,
    [c.req.query("cursor") ?? "", limit + 1],
  );
  const page = rows.slice(0, limit).map((r) => ({ row: r, s: JSON.parse(r.snapshot_json) as CourseSnapshot }));
  return send(c, {
    data: page.map(({ row, s }) => ({
      id: s.id, venue_id: s.venue_id, version: row.version, published_at: row.published_at, values: plain(s.fields),
      tee_sets: s.tee_sets.map((t) => ({ id: t.id, key: t.key, values: plain(t.fields) })),
      holes: s.holes.map((h) => ({ number: h.number, values: plain(h.fields), tees: h.tees.map((t) => ({ tee_set_id: t.tee_set_id, values: plain(t.fields) })) })),
    })),
    next_cursor: rows.length > limit ? page[page.length - 1]!.row.root_id : null,
    attribution: await attributions(db, ...page.map((p) => p.s)),
  });
});

const VENUE_CSV = ["id", "name", "country_code", "region", "locality", "address", "postcode", "latitude", "longitude", "website", "phone", "holes_total", "opened_year", "designer", "driving_range", "opening_hours", "booking_url", "version", "published_at", "english_name"];

/** Every venue with everything held on it, and its id in each source it came from. JSON, or CSV for a spreadsheet. */
v1.get("/export/venues", async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const format = c.req.query("format") ?? "json";
  if (format !== "json" && format !== "csv") throw badRequest("invalid_field", "format must be json or csv");
  const country = (c.req.query("country") ?? "").toUpperCase();
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 200) || 200, 1), 200);
  const rows = await db.all<HeadRow & { ids: string }>(
    `SELECT v.id AS root_id, p.version, p.published_at, p.snapshot_json, p.snapshot_hash,
       (SELECT json_group_array(json_array(e.system, e.value)) FROM external_ids e WHERE e.entity_type = 'venue' AND e.entity_id = v.id AND e.status = 'linked') AS ids
     FROM venues v JOIN published_heads h ON h.root_type = 'venue' AND h.root_id = v.id JOIN publications p ON p.id = h.publication_id
     WHERE v.status = 'published' ${fixtureFilter(c.env, "v")} AND v.id > ? ${country ? "AND v.country_code = ?" : ""} ORDER BY v.id LIMIT ?`,
    [c.req.query("cursor") ?? "", ...(country ? [country] : []), limit + 1],
  );
  const page = rows.slice(0, limit).map((r) => ({ r, s: JSON.parse(r.snapshot_json) as VenueSnapshot }));
  const next = rows.length > limit ? page[page.length - 1]!.r.root_id : null;
  if (format === "csv") {
    if (next) c.header("X-Next-Cursor", next);
    c.header("Cache-Control", "private, max-age=60");
    return c.body(csv(page.map(({ r, s }) => ({ id: s.id, ...Object.fromEntries(Object.entries(s.fields).map(([k, v]) => [k, v.value])), version: r.version, published_at: r.published_at })), VENUE_CSV), 200, { "content-type": "text/csv; charset=utf-8" });
  }
  return send(c, {
    data: page.map(({ r, s }) => ({ id: s.id, version: r.version, published_at: r.published_at, values: plain(s.fields), ids: (JSON.parse(r.ids) as [string, string][]).map(([system, value]) => ({ system, value })) })),
    next_cursor: next,
    attribution: await attributions(db, ...page.map((p) => p.s)),
  });
});

/** Listings that turned out to be a second copy of a club, and the Wedge ID to use instead. Asking for an old id leads there too. */
v1.get("/merged", async (c) => c.json({ data: await new D1Adapter(c.env.CORE_DB).all(`SELECT v.id, v.merged_into, v.updated_at AS at FROM venues v WHERE v.merged_into IS NOT NULL ${fixtureFilter(c.env, "v")} ORDER BY v.updated_at DESC LIMIT 5000`) }));

/** Another system's id for a venue, turned into ours. */
v1.get("/ids/:system/:value", async (c) => {
  const row = await new D1Adapter(c.env.CORE_DB).first<{ id: string; name: string | null; english_name: string | null }>(
    `SELECT v.id, v.name, v.english_name FROM external_ids e JOIN venues o ON o.id = e.entity_id JOIN venues v ON v.id = COALESCE(o.merged_into, o.id) WHERE e.system = ? AND e.value = ? AND e.status = 'linked' AND e.entity_type = 'venue' AND v.status = 'published' ${fixtureFilter(c.env, "v")}`,
    [c.req.param("system"), c.req.param("value")]);
  if (!row) throw notFound("We don't hold a venue with that id");
  return send(c, { venue_id: row.id, name: row.name, english_name: row.english_name });
});

/** Your list of clubs, turned into Wedge IDs. Nothing you send is kept. */
v1.post("/match", async (c) => {
  const b = await jsonBody(c, 50_000);
  return c.json({ data: await matchVenues(new D1Adapter(c.env.CORE_DB), parseWanted(b.places), fixtureFilter(c.env, "v")) });
});

/** Weather, daylight and the best few hours to play. */
v1.get("/venues/:id/conditions", async (c) => {
  c.header("Cache-Control", "private, max-age=600");
  return c.json(await conditionsAt(c.env, new D1Adapter(c.env.CORE_DB), c.req.param("id"), fixtureFilter(c.env, "v")));
});

/** Which course somebody is standing on. The position isn't kept. */
v1.get("/here", async (c) => {
  c.header("Cache-Control", "private, no-store");
  return c.json(await whereAmI(new D1Adapter(c.env.CORE_DB), c.req.query("at") ?? "", fixtureFilter(c.env, "v")));
});

/** The year's weather, the best months to play, height above sea level, and the kitchen's hygiene rating. */
v1.get("/venues/:id/place", async (c) => {
  c.header("Cache-Control", "private, max-age=3600");
  return c.json(await placeOf(new D1Adapter(c.env.CORE_DB), c.req.param("id"), fixtureFilter(c.env, "v")));
});

/** A few sentences about a venue, ready to show. */
v1.get("/venues/:id/about", async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const row = await head(c, db, "venue", c.req.param("id"));
  const a = await aboutVenue(db, c.req.param("id"), fixtureFilter(c.env, "v"));
  if (!a) throw notFound("Venue not found");
  const { place: _, credits, ...rest } = a;
  return send(c, { ...rest, attribution: [...(await attributions(db, JSON.parse(row.snapshot_json) as Snapshot)), ...credits] });
});

/** Golf products that have been recalled. */
v1.get("/when-to-play", async (c) => c.json(await whenToPlay(new D1Adapter(c.env.CORE_DB), c.req.query("month") ? Number(c.req.query("month")) : null, c.req.query("country") ?? null)));
v1.get("/recalls", async (c) => c.json(await recalls(new D1Adapter(c.env.CORE_DB), (c.req.query("q") ?? "").slice(0, 100))));

/** Tournaments played at one venue, newest first. */
v1.get("/venues/:id/tournaments", async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  await head(c, db, "venue", c.req.param("id"));
  const v = await db.first<{ id: string; name: string | null; latitude: number | null; longitude: number | null }>("SELECT id, name, latitude, longitude FROM venues WHERE id = ?", [c.req.param("id")]);
  return send(c, { data: v ? await tournamentsAt(db, v) : [], source: SOURCE });
});

v1.get("/tournaments", async (c) => {
  const limit = Math.min(Math.max(Math.trunc(Number(c.req.query("limit") ?? 50)) || 50, 1), 200), offset = Math.min(Math.max(Math.trunc(Number(c.req.query("cursor") ?? 0)) || 0, 0), 100_000);
  const r = await tournaments(new D1Adapter(c.env.CORE_DB), { q: c.req.query("q"), series: c.req.query("series"), year: c.req.query("year"), country: c.req.query("country"), limit, offset });
  return send(c, { ...r, next_cursor: offset + r.data.length < r.total ? String(offset + r.data.length) : null });
});

v1.get("/venues/:id", async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const row = await head(c, db, "venue", c.req.param("id"));
  const s = JSON.parse(row.snapshot_json) as VenueSnapshot;
  const courses = await db.all<{ id: string; name: string | null; holes_count: number | null }>(
    `SELECT id, name, holes_count FROM courses c WHERE venue_id = ? AND status = 'published' ${fixtureFilter(c.env, "c")} ORDER BY normalised_name`,
    [s.id],
  );
  // Counts what this database can serve. Nothing about the provider or OpenStreetMap leaves with it.
  const [images, rich] = await Promise.all([picturesOf(db, s.id), richnessOf(c.env, [s.id], false)]);
  const r = rich.get(s.id)!;
  return send(c, { id: s.id, version: row.version, published_at: row.published_at, values: plain(s.fields), provenance: provenance(s.fields), courses, images: images.map(({ id: _, ...i }) => i), completeness: { percent: r.score, missing: r.parts.filter((p) => p.from !== "wedge").map((p) => p.key) }, attribution: await attributions(db, s) });
});

v1.get("/equipment", async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const q = normaliseName(c.req.query("q") ?? "");
  const brand = c.req.query("brand") ?? "";
  const category = c.req.query("category") ?? "";
  if (category && !(EQUIPMENT_CATEGORIES as readonly string[]).includes(category)) throw badRequest("invalid_field", `category must be one of ${EQUIPMENT_CATEGORIES.join(", ")}`);
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 50) || 50, 1), 200);
  const rows = await db.all<{ id: string; snapshot_json: string }>(
    `SELECT m.id, m.brand, m.name, m.category, m.family, m.model_year, p.version, p.published_at, p.snapshot_json
     FROM equipment_models m JOIN published_heads h ON h.root_type = 'equipment' AND h.root_id = m.id JOIN publications p ON p.id = h.publication_id
     WHERE (? = '' OR m.normalised_name LIKE ?) AND (? = '' OR m.brand = ? COLLATE NOCASE) AND (? = '' OR m.category = ?) AND m.id > ? ${fixtureFilter(c.env, "p")}
     ORDER BY m.id LIMIT ?`,
    [q, `%${q}%`, brand, brand, category, category, c.req.query("cursor") ?? "", limit + 1],
  );
  const page = rows.slice(0, limit);
  const sources = await attributions(db, ...page.map((r) => JSON.parse(r.snapshot_json) as Snapshot));
  return send(c, {
    data: page.map(({ snapshot_json: _s, ...r }) => r),
    next_cursor: rows.length > limit ? page[page.length - 1]!.id : null,
    attribution: sources,
  });
});

v1.get("/equipment/:id", async (c) => {
  const db = new D1Adapter(c.env.CORE_DB);
  const row = await head(c, db, "equipment", c.req.param("id"));
  const s = JSON.parse(row.snapshot_json) as EquipmentSnapshot;
  return send(c, {
    id: s.id, version: row.version, published_at: row.published_at, values: plain(s.fields), provenance: provenance(s.fields),
    variants: s.variants.map((v) => ({ id: v.id, key: v.key, values: plain(v.fields), provenance: provenance(v.fields) })),
    attribution: await attributions(db, s),
  });
});

/** Rules, formats and golf words in plain English. Wedge's own writing, so it can be shown anywhere. */
v1.get("/guide", (c) => {
  const kind = c.req.query("kind") ?? "";
  if (kind && !["rule", "format", "word"].includes(kind)) throw badRequest("invalid_field", "kind must be rule, format or word");
  return send(c, { edition: EDITION, note: GUIDE_NOTE, data: findGuide((c.req.query("q") ?? "").slice(0, 200), kind) });
});
v1.get("/guide/:id", (c) => {
  const entry = GUIDE.find((g) => g.id === c.req.param("id"));
  if (!entry) throw notFound("No guide entry with that id");
  return send(c, { edition: EDITION, note: GUIDE_NOTE, ...entry });
});

/** Handicap strokes, net score and Stableford for one round. Nothing is stored. */
v1.post("/scoring", async (c) => {
  const b = await jsonBody(c, 20_000);
  const n = (o: Record<string, unknown>, k: string) => { const v = o[k]; if (typeof v !== "number" || !Number.isFinite(v)) throw badRequest("invalid_field", `${k} must be a number`); return v; };
  const holes = Array.isArray(b.holes) ? (b.holes as Record<string, unknown>[]) : [];
  if (holes.length !== 9 && holes.length !== 18) throw badRequest("invalid_field", "holes must list 9 or 18 holes");
  const card = holes.map((h) => ({ number: n(h, "number"), par: n(h, "par"), stroke_index: n(h, "stroke_index") }));
  const tee = { par: card.reduce((t, h) => t + h.par, 0), course_rating: n(b, "course_rating"), slope_rating: n(b, "slope_rating") };
  const [index, size] = [n(b, "handicap_index"), holes.length as 9 | 18];
  try {
    const playing = playingHandicap(index, tee, b.allowance === undefined ? 1 : n(b, "allowance"), size);
    return c.json({ course_handicap: courseHandicap(index, tee, size), playing_handicap: playing, ...scoreRound(playing, card, holes.map((h) => (h.gross == null ? null : n(h, "gross")))) });
  } catch (e) {
    if (e instanceof RangeError) throw badRequest("invalid_field", e.message);
    throw e;
  }
});

/** What a shot plays like after slope, wind and air. Nothing is stored. */
v1.post("/plays-like", async (c) => {
  const b = await jsonBody(c, 2_000);
  const v = (k: string, min: number, max: number) => {
    const x = b[k];
    if (x == null) return undefined;
    if (typeof x !== "number" || !(x >= min && x <= max)) throw badRequest("invalid_field", `${k} must be a number from ${min} to ${max}`);
    return x;
  };
  const yards = v("yards", 1, 700);
  if (yards === undefined) throw badRequest("missing_field", "yards is required");
  const wind = { wind_ms: v("wind_ms", 0, 60), wind_from_deg: v("wind_from_deg", 0, 360), shot_deg: v("shot_deg", 0, 360) };
  if (wind.wind_ms && (wind.wind_from_deg === undefined || wind.shot_deg === undefined)) throw badRequest("missing_field", "Wind needs wind_from_deg and shot_deg too");
  return c.json({ ...playsLike(yards, { ...wind, rise_m: v("rise_m", -200, 200), temp_c: v("temp_c", -30, 55), altitude_m: v("altitude_m", -450, 5000) }), note: "A rule of thumb for a full shot, not a measurement." });
});

/** A question in plain words, answered from the data here. Notes only with a key that's allowed them. */
v1.post("/ask", async (c) => {
  const b = await jsonBody(c, 20_000);
  const me = c.var.actor;
  return c.json(await ask(c.env, str(b, "question", { required: true, max: 500 })!, { before: b.before, notes: me.kind === "token" && me.notes }));
});

v1.get("/changes", async (c) => {
  const since = c.req.query("since");
  if (!since || Number.isNaN(Date.parse(since))) throw badRequest("missing_field", "since must be an ISO date");
  const db = new D1Adapter(c.env.CORE_DB);
  const cursor = c.req.query("cursor") ?? "";
  const from = new Date(since);
  // An id starts with when it was made, so the ids are already in order. A little early, as a version gets its id just before it's published.
  const start = idAt(Math.max(0, from.getTime() - 60_000));
  const rows = await db.all<{ id: string }>(
    `SELECT id, root_type, root_id, version, published_at, CASE WHEN rollback_of IS NULL THEN 'published' ELSE 'rolled_back' END AS change
     FROM publications p WHERE p.id > ? AND p.published_at >= ? ${fixtureFilter(c.env, "p")} ORDER BY p.id LIMIT 201`,
    [cursor > start ? cursor : start, from.toISOString()],
  );
  const page = rows.slice(0, 200);
  return send(c, { data: page, next_cursor: rows.length > 200 ? page[page.length - 1]!.id : null });
});

v1.get("/osm/courses/:id/geometry", (c) => {
  if (c.env.OSM_API_ENABLED !== "true") throw forbidden("OSM geometry is disabled until licensing is confirmed");
  throw notFound("Not available yet");
});
