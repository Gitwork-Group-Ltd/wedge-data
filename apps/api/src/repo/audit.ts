import type { SqlDb, Stmt } from "../lib/db.js";
import { nowIso, uuidv7 } from "../lib/ids.js";

export function auditStmt(actor: string, action: string, entityType: string | null, entityId: string | null, detail?: unknown): Stmt {
  return {
    sql: "INSERT INTO audit_log (id, at, actor, action, entity_type, entity_id, detail_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
    params: [uuidv7(), nowIso(), actor, action, entityType, entityId, detail === undefined ? null : JSON.stringify(detail)],
  };
}

export class AuditRepo {
  constructor(private readonly db: SqlDb) {}

  async log(actor: string, action: string, entityType: string | null, entityId: string | null, detail?: unknown) {
    const s = auditStmt(actor, action, entityType, entityId, detail);
    await this.db.run(s.sql, s.params);
  }

  list(filter: { entityType?: string; entityId?: string; limit?: number }) {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (filter.entityType) {
      where.push("entity_type = ?");
      params.push(filter.entityType);
    }
    if (filter.entityId) {
      where.push("entity_id = ?");
      params.push(filter.entityId);
    }
    params.push(Math.min(filter.limit ?? 100, 500));
    return this.db.all(
      `SELECT id, at, actor, action, entity_type, entity_id, detail_json FROM audit_log ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY at DESC, id DESC LIMIT ?`,
      params,
    );
  }
}
