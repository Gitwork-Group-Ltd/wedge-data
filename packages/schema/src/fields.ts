/**
 * Field registry: every value the hub can hold is one (entity, field) pair listed here.
 * A claim must name a registered field, and its value must match the field's type.
 * Units are kept as supplied (yards or metres); nothing is converted on storage.
 */

export const ENTITY_TYPES = ["venue", "course", "tee_set", "hole", "hole_tee"] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

export type FieldKind = "text" | "int" | "number" | "url" | "country" | "enum" | "length";

export interface FieldDef {
  kind: FieldKind;
  /** For enums. */
  options?: readonly string[];
  /** Inclusive numeric bounds that are impossible to exceed (hard validation on input). */
  min?: number;
  max?: number;
  label: string;
}

export const LENGTH_UNITS = ["yards", "metres"] as const;
export type LengthUnit = (typeof LENGTH_UNITS)[number];

export const FIELDS: Record<EntityType, Record<string, FieldDef>> = {
  venue: {
    name: { kind: "text", label: "Name" },
    country_code: { kind: "country", label: "Country" },
    region: { kind: "text", label: "Region" },
    locality: { kind: "text", label: "Town or city" },
    latitude: { kind: "number", min: -90, max: 90, label: "Latitude" },
    longitude: { kind: "number", min: -180, max: 180, label: "Longitude" },
    website: { kind: "url", label: "Website" },
    phone: { kind: "text", label: "Phone" },
  },
  course: {
    name: { kind: "text", label: "Name" },
    holes_count: { kind: "int", min: 1, max: 72, label: "Holes" },
    par_total: { kind: "int", min: 1, max: 400, label: "Par" },
    status: { kind: "enum", options: ["open", "closed", "unknown"], label: "Status" },
  },
  tee_set: {
    name: { kind: "text", label: "Tee name" },
    colour: { kind: "text", label: "Colour" },
    gender: { kind: "enum", options: ["men", "women", "mixed", "unknown"], label: "Gender" },
    par_total: { kind: "int", min: 1, max: 400, label: "Par" },
    length_total: { kind: "length", min: 1, max: 20000, label: "Total length" },
    course_rating: { kind: "number", min: 1, max: 200, label: "Course rating" },
    slope_rating: { kind: "int", min: 1, max: 300, label: "Slope" },
  },
  hole: {
    par: { kind: "int", min: 1, max: 9, label: "Par" },
  },
  hole_tee: {
    par: { kind: "int", min: 1, max: 9, label: "Par" },
    stroke_index: { kind: "int", min: 1, max: 36, label: "Stroke index" },
    length: { kind: "length", min: 1, max: 1500, label: "Length" },
  },
};

export type ClaimValue = string | number;

export interface FieldCheck {
  ok: boolean;
  error?: string;
}

const COUNTRY_RE = /^[A-Z]{2}$/;

/** Checks one value against its field definition. Null is never a valid claim: missing means no claim. */
export function checkFieldValue(
  entity: EntityType,
  field: string,
  value: unknown,
  unit: string | null | undefined,
): FieldCheck {
  const def = FIELDS[entity]?.[field];
  if (!def) return { ok: false, error: `Unknown field ${entity}.${field}` };
  if (value === null || value === undefined || value === "") {
    return { ok: false, error: "A claim needs a value. Missing data is no claim, not an empty one." };
  }
  if (def.kind === "length") {
    if (!unit || !(LENGTH_UNITS as readonly string[]).includes(unit)) {
      return { ok: false, error: `${field} needs a unit: yards or metres` };
    }
  } else if (unit) {
    return { ok: false, error: `${field} takes no unit` };
  }
  switch (def.kind) {
    case "text":
      if (typeof value !== "string" || value.trim().length === 0 || value.length > 300) {
        return { ok: false, error: `${field} must be text of 1 to 300 characters` };
      }
      return { ok: true };
    case "url":
      if (typeof value !== "string") return { ok: false, error: `${field} must be a URL` };
      try {
        const u = new URL(value);
        if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("scheme");
      } catch {
        return { ok: false, error: `${field} must be an http(s) URL` };
      }
      return { ok: true };
    case "country":
      if (typeof value !== "string" || !COUNTRY_RE.test(value)) {
        return { ok: false, error: `${field} must be an ISO 3166-1 alpha-2 code, e.g. GB` };
      }
      return { ok: true };
    case "enum":
      if (typeof value !== "string" || !def.options?.includes(value)) {
        return { ok: false, error: `${field} must be one of ${def.options?.join(", ")}` };
      }
      return { ok: true };
    case "int":
    case "number":
    case "length": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return { ok: false, error: `${field} must be a number` };
      }
      if (def.kind === "int" && !Number.isInteger(value)) {
        return { ok: false, error: `${field} must be a whole number` };
      }
      if (value === 0) return { ok: false, error: `${field} cannot be 0. Missing data is no claim.` };
      if (def.min !== undefined && value < def.min) return { ok: false, error: `${field} below ${def.min}` };
      if (def.max !== undefined && value > def.max) return { ok: false, error: `${field} above ${def.max}` };
      return { ok: true };
    }
  }
}

export function isEntityType(x: unknown): x is EntityType {
  return typeof x === "string" && (ENTITY_TYPES as readonly string[]).includes(x);
}
