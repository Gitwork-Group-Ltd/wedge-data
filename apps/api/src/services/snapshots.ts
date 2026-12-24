/**
 * Building, validating and materialising published snapshots.
 *
 * A snapshot is the head version plus approved claims. Claims only ever replace the
 * exact field they target; nothing is averaged or merged by priority.
 */
import {
  fv,
  type CourseCard,
  type CourseSnapshot,
  type EntityType,
  type EquipmentSnapshot,
  type FieldMap,
  type LengthUnit,
  type PublishedValue,
  type Snapshot,
  type VenueSnapshot,
} from "@hub/schema";
import type { SqlDb, Stmt } from "../lib/db.js";
import { nowIso } from "../lib/ids.js";
import { normaliseName } from "../lib/normalise.js";

export interface CourseIdentity {
  course_id: string;
  venue_id: string;
  tee_sets: { id: string; key: string }[];
  holes: { id: string; number: number }[];
  hole_tees: { id: string; hole_id: string; tee_set_id: string }[];
}

export async function loadCourseIdentity(db: SqlDb, courseId: string): Promise<CourseIdentity | null> {
  const course = await db.first<{ id: string; venue_id: string }>("SELECT id, venue_id FROM courses WHERE id = ?", [courseId]);
  if (!course) return null;
  const tee_sets = await db.all<{ id: string; key: string }>("SELECT id, key FROM tee_sets WHERE course_id = ? ORDER BY key", [courseId]);
  const holes = await db.all<{ id: string; number: number }>("SELECT id, number FROM holes WHERE course_id = ? ORDER BY number", [courseId]);
  const hole_tees = await db.all<{ id: string; hole_id: string; tee_set_id: string }>(
    "SELECT ht.id, ht.hole_id, ht.tee_set_id FROM hole_tees ht JOIN holes h ON h.id = ht.hole_id WHERE h.course_id = ?",
    [courseId],
  );
  return { course_id: course.id, venue_id: course.venue_id, tee_sets, holes, hole_tees };
}

/** A claim ready to be applied, with its provenance resolved. */
export interface ResolvedClaim {
  entity_type: EntityType;
  entity_id: string;
  field: string;
  value: PublishedValue;
}

export function emptyCourseSnapshot(courseId: string, venueId: string): CourseSnapshot {
  return { kind: "course", id: courseId, venue_id: venueId, fields: {}, tee_sets: [], holes: [] };
}

export function emptyVenueSnapshot(venueId: string): VenueSnapshot {
  return { kind: "venue", id: venueId, fields: {} };
}

export function emptyEquipmentSnapshot(modelId: string): EquipmentSnapshot {
  return { kind: "equipment", id: modelId, fields: {}, variants: [] };
}

/** Variant id to key, for one model. */
export async function loadVariants(db: SqlDb, modelId: string): Promise<Map<string, string>> {
  const rows = await db.all<{ id: string; key: string }>("SELECT id, key FROM equipment_variants WHERE model_id = ?", [modelId]);
  return new Map(rows.map((r) => [r.id, r.key]));
}

function cloneFields(f: FieldMap): FieldMap {
  return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, { ...v }]));
}

export function applyVenueClaims(base: VenueSnapshot, claims: ResolvedClaim[]): VenueSnapshot {
  const next: VenueSnapshot = { ...base, fields: cloneFields(base.fields) };
  for (const c of claims) {
    if (c.entity_type !== "venue" || c.entity_id !== base.id) throw new Error("claim target outside venue");
    next.fields[c.field] = c.value;
  }
  return next;
}

export function applyEquipmentClaims(base: EquipmentSnapshot, variants: Map<string, string>, claims: ResolvedClaim[]): EquipmentSnapshot {
  const next: EquipmentSnapshot = { ...base, fields: cloneFields(base.fields), variants: base.variants.map((v) => ({ ...v, fields: cloneFields(v.fields) })) };
  for (const c of claims) {
    if (c.entity_type === "equipment_model") {
      if (c.entity_id !== base.id) throw new Error("claim target outside model");
      next.fields[c.field] = c.value;
      continue;
    }
    const key = variants.get(c.entity_id);
    if (c.entity_type !== "equipment_variant" || !key) throw new Error("claim target outside model");
    let v = next.variants.find((x) => x.id === c.entity_id);
    if (!v) next.variants.push((v = { id: c.entity_id, key, fields: {} }));
    v.fields[c.field] = c.value;
  }
  next.variants.sort((a, b) => a.key.localeCompare(b.key, "en", { numeric: true }));
  return next;
}

export function applyCourseClaims(base: CourseSnapshot, identity: CourseIdentity, claims: ResolvedClaim[]): CourseSnapshot {
  const next: CourseSnapshot = {
    ...base,
    fields: cloneFields(base.fields),
    tee_sets: base.tee_sets.map((t) => ({ ...t, fields: cloneFields(t.fields) })),
    holes: base.holes.map((h) => ({ ...h, fields: cloneFields(h.fields), tees: h.tees.map((t) => ({ ...t, fields: cloneFields(t.fields) })) })),
  };
  const teeKey = new Map(identity.tee_sets.map((t) => [t.id, t.key]));
  const holeNumber = new Map(identity.holes.map((h) => [h.id, h.number]));
  const holeTee = new Map(identity.hole_tees.map((ht) => [ht.id, ht]));

  const teeSet = (id: string) => {
    let t = next.tee_sets.find((x) => x.id === id);
    if (!t) {
      const key = teeKey.get(id);
      if (!key) throw new Error("unknown tee set");
      t = { id, key, fields: {} };
      next.tee_sets.push(t);
    }
    return t;
  };
  const hole = (id: string) => {
    let h = next.holes.find((x) => x.id === id);
    if (!h) {
      const number = holeNumber.get(id);
      if (number === undefined) throw new Error("unknown hole");
      h = { id, number, fields: {}, tees: [] };
      next.holes.push(h);
    }
    return h;
  };

  for (const c of claims) {
    switch (c.entity_type) {
      case "course":
        if (c.entity_id !== base.id) throw new Error("claim target outside course");
        next.fields[c.field] = c.value;
        break;
      case "tee_set":
        teeSet(c.entity_id).fields[c.field] = c.value;
        break;
      case "hole":
        hole(c.entity_id).fields[c.field] = c.value;
        break;
      case "hole_tee": {
        const ht = holeTee.get(c.entity_id);
        if (!ht) throw new Error("unknown hole tee");
        teeSet(ht.tee_set_id);
        const h = hole(ht.hole_id);
        let t = h.tees.find((x) => x.id === c.entity_id);
        if (!t) {
          t = { id: c.entity_id, tee_set_id: ht.tee_set_id, fields: {} };
          h.tees.push(t);
        }
        t.fields[c.field] = c.value;
        break;
      }
      default:
        throw new Error(`claim type ${c.entity_type} not allowed on a course`);
    }
  }

  const keyOf = (id: string) => teeKey.get(id) ?? next.tee_sets.find((t) => t.id === id)?.key ?? id;
  next.tee_sets.sort((a, b) => a.key.localeCompare(b.key));
  next.holes.sort((a, b) => a.number - b.number);
  for (const h of next.holes) h.tees.sort((a, b) => keyOf(a.tee_set_id).localeCompare(keyOf(b.tee_set_id)));
  return next;
}

const num = (v: unknown): number | null => (typeof v === "number" ? v : null);
const txt = (v: unknown): string | null => (typeof v === "string" ? v : null);
const unitOf = (f: FieldMap, key: string): LengthUnit | null => f[key]?.unit ?? null;

export function courseCard(s: CourseSnapshot): CourseCard {
  return {
    holes_count: num(fv(s.fields, "holes_count")),
    par_total: num(fv(s.fields, "par_total")),
    tee_sets: s.tee_sets.map((t) => ({
      id: t.id,
      name: txt(fv(t.fields, "name")) ?? t.key,
      par_total: num(fv(t.fields, "par_total")),
      length_total: num(fv(t.fields, "length_total")),
      unit: unitOf(t.fields, "length_total"),
      course_rating: num(fv(t.fields, "course_rating")),
      slope_rating: num(fv(t.fields, "slope_rating")),
    })),
    holes: s.holes.map((h) => ({
      number: h.number,
      par: num(fv(h.fields, "par")),
      tees: h.tees.map((t) => ({
        tee_set_id: t.tee_set_id,
        par: num(fv(t.fields, "par")),
        stroke_index: num(fv(t.fields, "stroke_index")),
        length: num(fv(t.fields, "length")),
        unit: unitOf(t.fields, "length"),
      })),
    })),
  };
}

/**
 * Statements that write a snapshot into the entity tables. Rows are reset first, so a
 * rollback that removes a value really removes it. One JSON parameter per table keeps
 * the statement count low (D1 limits queries per request).
 */
export function materialiseStmts(snapshot: Snapshot): Stmt[] {
  const now = nowIso();
  if (snapshot.kind === "equipment") {
    const f = snapshot.fields;
    const [brand, name] = [txt(fv(f, "brand")), txt(fv(f, "name"))];
    return [{
      sql: `UPDATE equipment_models SET status = 'published', brand = ?, name = ?, normalised_name = ?, category = ?, family = ?, model_year = ?, set_makeup = ?, updated_at = ? WHERE id = ?`,
      params: [brand, name, normaliseName(`${brand ?? ""} ${name ?? ""}`), txt(fv(f, "category")), txt(fv(f, "family")), num(fv(f, "model_year")), txt(fv(f, "set_makeup")), now, snapshot.id],
    }];
  }
  if (snapshot.kind === "venue") {
    const f = snapshot.fields;
    const name = txt(fv(f, "name"));
    return [
      {
        sql: `UPDATE venues SET status = 'published', name = ?, normalised_name = ?, country_code = ?, region = ?, locality = ?, latitude = ?, longitude = ?, website = ?, phone = ?, address = ?, postcode = ?, holes_total = ?, opened_year = ?, designer = ?, driving_range = ?, opening_hours = ?, booking_url = ?, updated_at = ? WHERE id = ?`,
        params: [
          name, name ? normaliseName(name) : null, txt(fv(f, "country_code")), txt(fv(f, "region")), txt(fv(f, "locality")),
          num(fv(f, "latitude")), num(fv(f, "longitude")), txt(fv(f, "website")), txt(fv(f, "phone")), txt(fv(f, "address")), txt(fv(f, "postcode")),
          num(fv(f, "holes_total")), num(fv(f, "opened_year")), txt(fv(f, "designer")), txt(fv(f, "driving_range")), txt(fv(f, "opening_hours")), txt(fv(f, "booking_url")), now, snapshot.id,
        ],
      },
    ];
  }

  const f = snapshot.fields;
  const name = txt(fv(f, "name"));
  const tees = snapshot.tee_sets.map((t) => ({
    id: t.id, name: fv(t.fields, "name"), colour: fv(t.fields, "colour"), gender: fv(t.fields, "gender"), par_total: fv(t.fields, "par_total"),
    length_total: fv(t.fields, "length_total"), length_unit: unitOf(t.fields, "length_total"), course_rating: fv(t.fields, "course_rating"), slope_rating: fv(t.fields, "slope_rating"),
  }));
  const holes = snapshot.holes.map((h) => ({ id: h.id, par: fv(h.fields, "par") }));
  const holeTees = snapshot.holes.flatMap((h) =>
    h.tees.map((t) => ({ id: t.id, par: fv(t.fields, "par"), stroke_index: fv(t.fields, "stroke_index"), length: fv(t.fields, "length"), length_unit: unitOf(t.fields, "length") })),
  );

  return [
    {
      sql: `UPDATE courses SET status = 'published', name = ?, normalised_name = ?, holes_count = ?, par_total = ?, course_status = ?, updated_at = ? WHERE id = ?`,
      params: [name, name ? normaliseName(name) : null, num(fv(f, "holes_count")), num(fv(f, "par_total")), txt(fv(f, "status")), now, snapshot.id],
    },
    {
      sql: `UPDATE tee_sets SET name = NULL, colour = NULL, gender = NULL, par_total = NULL, length_total = NULL, length_unit = NULL, course_rating = NULL, slope_rating = NULL WHERE course_id = ?`,
      params: [snapshot.id],
    },
    {
      sql: `UPDATE tee_sets SET name = j.name, colour = j.colour, gender = j.gender, par_total = j.par_total, length_total = j.length_total, length_unit = j.length_unit, course_rating = j.course_rating, slope_rating = j.slope_rating
        FROM (SELECT json_extract(value,'$.id') AS id, json_extract(value,'$.name') AS name, json_extract(value,'$.colour') AS colour, json_extract(value,'$.gender') AS gender,
          json_extract(value,'$.par_total') AS par_total, json_extract(value,'$.length_total') AS length_total, json_extract(value,'$.length_unit') AS length_unit,
          json_extract(value,'$.course_rating') AS course_rating, json_extract(value,'$.slope_rating') AS slope_rating FROM json_each(?)) AS j
        WHERE tee_sets.id = j.id`,
      params: [JSON.stringify(tees)],
    },
    { sql: `UPDATE holes SET par = NULL WHERE course_id = ?`, params: [snapshot.id] },
    {
      sql: `UPDATE holes SET par = j.par FROM (SELECT json_extract(value,'$.id') AS id, json_extract(value,'$.par') AS par FROM json_each(?)) AS j WHERE holes.id = j.id`,
      params: [JSON.stringify(holes)],
    },
    {
      sql: `UPDATE hole_tees SET par = NULL, stroke_index = NULL, length = NULL, length_unit = NULL WHERE hole_id IN (SELECT id FROM holes WHERE course_id = ?)`,
      params: [snapshot.id],
    },
    {
      sql: `UPDATE hole_tees SET par = j.par, stroke_index = j.stroke_index, length = j.length, length_unit = j.length_unit
        FROM (SELECT json_extract(value,'$.id') AS id, json_extract(value,'$.par') AS par, json_extract(value,'$.stroke_index') AS stroke_index,
          json_extract(value,'$.length') AS length, json_extract(value,'$.length_unit') AS length_unit FROM json_each(?)) AS j
        WHERE hole_tees.id = j.id`,
      params: [JSON.stringify(holeTees)],
    },
  ];
}
