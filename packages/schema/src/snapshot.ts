/**
 * Published snapshot shapes. A publication stores one of these as immutable JSON.
 * Every value carries its provenance: claim, source, licence, observed date and approver.
 */
import type { ClaimValue, LengthUnit } from "./fields.js";

export interface PublishedValue {
  value: ClaimValue;
  unit: LengthUnit | null;
  claim_id: string;
  source_id: string;
  source_name: string;
  licence: string;
  observed_at: string;
  approved_by: string;
  approved_at: string;
}

export type FieldMap = Record<string, PublishedValue>;

export interface HoleTeeSnapshot {
  id: string;
  tee_set_id: string;
  fields: FieldMap;
}

export interface HoleSnapshot {
  id: string;
  number: number;
  fields: FieldMap;
  tees: HoleTeeSnapshot[];
}

export interface TeeSetSnapshot {
  id: string;
  /** Stable key within the course, e.g. "white-men". */
  key: string;
  fields: FieldMap;
}

export interface CourseSnapshot {
  kind: "course";
  id: string;
  venue_id: string;
  fields: FieldMap;
  tee_sets: TeeSetSnapshot[];
  holes: HoleSnapshot[];
}

export interface VenueSnapshot {
  kind: "venue";
  id: string;
  fields: FieldMap;
}

export type Snapshot = CourseSnapshot | VenueSnapshot;

export interface Attribution {
  source_id: string;
  name: string;
  licence: string;
  attribution: string;
  terms_url: string;
}

/** Plain value of a field, or null when absent. */
export function fv(fields: FieldMap | undefined, key: string): ClaimValue | null {
  return fields?.[key]?.value ?? null;
}
