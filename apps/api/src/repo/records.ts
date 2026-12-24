import type { SqlDb } from "../lib/db.js";
import { nowIso, uuidv7 } from "../lib/ids.js";

export interface SourceRecordRow {
  id: string;
  source_id: string;
  url: string | null;
  title: string | null;
  fetched_at: string;
  content_hash: string | null;
  r2_key: string | null;
  contributor_hash: string | null;
  metadata_json: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  is_fixture: number;
}

export interface NewRecord {
  source_id: string;
  url: string | null;
  title: string | null;
  fetched_at: string;
  content_hash: string | null;
  contributor_hash: string | null;
  metadata_json: string | null;
  idempotency_key: string;
  created_by: string;
  /** The connection that brought it in, when there was one. */
  integration_id?: string | null;
  is_fixture: number;
}

export class RecordsRepo {
  constructor(private readonly db: SqlDb) {}

  get(id: string) {
    return this.db.first<SourceRecordRow>("SELECT * FROM source_records WHERE id = ?", [id]);
  }

  byKey(key: string) {
    return this.db.first<SourceRecordRow>("SELECT * FROM source_records WHERE idempotency_key = ?", [key]);
  }

  /** Idempotent: the same key returns the existing record and creates nothing. */
  async create(r: NewRecord): Promise<{ id: string; created: boolean }> {
    const existing = await this.byKey(r.idempotency_key);
    if (existing) return { id: existing.id, created: false };
    const id = uuidv7();
    await this.db.run(
      `INSERT INTO source_records (id, source_id, url, title, fetched_at, content_hash, contributor_hash, metadata_json, idempotency_key, created_by, created_at, is_fixture, integration_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(idempotency_key) DO NOTHING`,
      [id, r.source_id, r.url, r.title, r.fetched_at, r.content_hash, r.contributor_hash, r.metadata_json, r.idempotency_key, r.created_by, nowIso(), r.is_fixture, r.integration_id ?? null],
    );
    const row = await this.byKey(r.idempotency_key);
    return { id: row!.id, created: row!.id === id };
  }
}
