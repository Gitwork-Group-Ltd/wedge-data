import type { SourceKind, SourceReviewState } from "@hub/schema";
import type { SqlDb } from "../lib/db.js";
import { nowIso, uuidv7 } from "../lib/ids.js";

export interface SourceRow {
  id: string;
  name: string;
  kind: SourceKind;
  licence: string;
  terms_url: string;
  date_checked: string;
  attribution: string;
  can_store: number;
  can_redistribute: number;
  can_use_with_ai: number;
  share_alike: number;
  max_cache_days: number | null;
  origin: "known" | "unknown";
  review_status: SourceReviewState;
  reviewed_by: string | null;
  reviewed_at: string | null;
  notes: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type NewSource = Omit<SourceRow, "id" | "review_status" | "reviewed_by" | "reviewed_at" | "created_at" | "updated_at">;

const COLS = "id, name, kind, licence, terms_url, date_checked, attribution, can_store, can_redistribute, can_use_with_ai, share_alike, max_cache_days, origin, review_status, reviewed_by, reviewed_at, notes, created_by, created_at, updated_at";

export class SourcesRepo {
  constructor(private readonly db: SqlDb) {}

  get(id: string) {
    return this.db.first<SourceRow>(`SELECT ${COLS} FROM sources WHERE id = ?`, [id]);
  }

  list() {
    return this.db.all<SourceRow>(`SELECT ${COLS} FROM sources ORDER BY name`);
  }

  /** New sources always start unreviewed. Editing the terms of a source sends it back to unreviewed. */
  async create(s: NewSource): Promise<string> {
    const id = uuidv7();
    const now = nowIso();
    await this.db.run(
      `INSERT INTO sources (id, name, kind, licence, terms_url, date_checked, attribution, can_store, can_redistribute, can_use_with_ai, share_alike, max_cache_days, origin, review_status, notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unreviewed', ?, ?, ?, ?)`,
      [id, s.name, s.kind, s.licence, s.terms_url, s.date_checked, s.attribution, s.can_store, s.can_redistribute, s.can_use_with_ai, s.share_alike, s.max_cache_days, s.origin, s.notes, s.created_by, now, now],
    );
    return id;
  }

  async update(id: string, s: Omit<NewSource, "created_by">) {
    return this.db.run(
      `UPDATE sources SET name = ?, kind = ?, licence = ?, terms_url = ?, date_checked = ?, attribution = ?, can_store = ?, can_redistribute = ?, can_use_with_ai = ?, share_alike = ?, max_cache_days = ?, origin = ?, notes = ?,
         review_status = 'unreviewed', reviewed_by = NULL, reviewed_at = NULL, updated_at = ? WHERE id = ?`,
      [s.name, s.kind, s.licence, s.terms_url, s.date_checked, s.attribution, s.can_store, s.can_redistribute, s.can_use_with_ai, s.share_alike, s.max_cache_days, s.origin, s.notes, nowIso(), id],
    );
  }

  async review(id: string, status: SourceReviewState, by: string) {
    const now = nowIso();
    return this.db.run("UPDATE sources SET review_status = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?", [status, by, now, now, id]);
  }
}
