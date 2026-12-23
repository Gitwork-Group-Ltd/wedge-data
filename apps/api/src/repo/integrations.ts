import type { SqlDb } from "../lib/db.js";
import { nowIso, uuidv7 } from "../lib/ids.js";

export type IntegrationKind = "api" | "rss" | "page" | "push";

export interface IntegrationInput {
  name: string;
  kind: IntegrationKind;
  purpose: "import" | "compare";
  source_id: string;
  url: string | null;
  auth_type: "none" | "bearer" | "header";
  auth_header: string | null;
  secret_name: string | null;
  provides: string | null;
  every_hours: number;
  course_id: string | null;
  /** How its records become ours. Without one, the AI agent reads it. */
  mapping_json: string | null;
  /** 1: every club's own website, from the venues list, instead of one address. */
  roster: 0 | 1;
}

export interface IntegrationRow extends IntegrationInput {
  id: string;
  sync_json: string | null;
  enabled: 0 | 1;
  last_check_at: string | null;
  last_check_ok: 0 | 1 | null;
  last_check_detail: string | null;
  last_run_at: string | null;
  last_run_ok: 0 | 1 | null;
  last_run_detail: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

const params = (i: IntegrationInput) => [i.name, i.kind, i.purpose, i.source_id, i.url, i.auth_type, i.auth_header, i.secret_name, i.provides, i.every_hours, i.course_id, i.mapping_json, i.roster];

export class IntegrationsRepo {
  constructor(private readonly db: SqlDb) {}

  get(id: string) {
    return this.db.first<IntegrationRow>("SELECT * FROM integrations WHERE id = ?", [id]);
  }

  list() {
    return this.db.all<IntegrationRow & { source_name: string; waiting: number; course_name: string | null; source_status: string; source_kind: string; records: number; last_record_at: string | null }>(
      `SELECT i.*, s.name AS source_name, s.review_status AS source_status, s.kind AS source_kind,
         (SELECT COUNT(*) FROM work_items w WHERE w.integration_id = i.id AND w.state IN ('queued','reading')) AS waiting,
         (SELECT c.name FROM courses c WHERE c.id = i.course_id) AS course_name,
         (SELECT COUNT(*) FROM source_records r WHERE r.integration_id = i.id) AS records,
         (SELECT MAX(r.created_at) FROM source_records r WHERE r.integration_id = i.id) AS last_record_at
       FROM integrations i JOIN sources s ON s.id = i.source_id ORDER BY i.name`,
    );
  }

  async create(i: IntegrationInput, by: string) {
    const id = uuidv7();
    const now = nowIso();
    await this.db.run(
      `INSERT INTO integrations (name, kind, purpose, source_id, url, auth_type, auth_header, secret_name, provides, every_hours, course_id, mapping_json, roster, id, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [...params(i), id, by, now, now],
    );
    return id;
  }

  /** Any edit switches the integration off and clears its last check, so it has to be tested again. */
  update(id: string, i: IntegrationInput) {
    return this.db.run(
      `UPDATE integrations SET name = ?, kind = ?, purpose = ?, source_id = ?, url = ?, auth_type = ?, auth_header = ?, secret_name = ?, provides = ?, every_hours = ?, course_id = ?, mapping_json = ?, roster = ?, sync_json = NULL,
         enabled = 0, last_check_at = NULL, last_check_ok = NULL, last_check_detail = NULL, updated_at = ? WHERE id = ?`,
      [...params(i), nowIso(), id],
    );
  }

  setEnabled(id: string, on: boolean) {
    return this.db.run("UPDATE integrations SET enabled = ?, updated_at = ? WHERE id = ?", [on ? 1 : 0, nowIso(), id]);
  }

  /** Switched on, not a push or compare-only one, and not run within its interval. Oldest first. */
  due(limit: number) {
    return this.db.all<IntegrationRow>(
      `SELECT * FROM integrations WHERE enabled = 1 AND roster = 0 AND kind <> 'push' AND purpose = 'import'
         AND (sync_json IS NOT NULL OR last_run_at IS NULL OR unixepoch(last_run_at) <= unixepoch('now') - every_hours * 3600)
       ORDER BY last_run_at IS NOT NULL, last_run_at LIMIT ?`,
      [limit],
    );
  }

  recordRun(id: string, ok: boolean, detail: string) {
    return this.db.run("UPDATE integrations SET last_run_at = ?, last_run_ok = ?, last_run_detail = ? WHERE id = ?", [nowIso(), ok ? 1 : 0, detail, id]);
  }

  recordCheck(id: string, ok: boolean, detail: string) {
    return this.db.run("UPDATE integrations SET last_check_at = ?, last_check_ok = ?, last_check_detail = ? WHERE id = ?", [nowIso(), ok ? 1 : 0, detail, id]);
  }
}
