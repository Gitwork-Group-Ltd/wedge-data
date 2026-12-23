import type { TokenScope } from "@hub/schema";
import type { SqlDb } from "../lib/db.js";
import { newToken, nowIso, sha256Hex, uuidv7 } from "../lib/ids.js";

export interface TokenRow {
  id: string;
  name: string;
  scope: TokenScope;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
  created_by: string;
  integration_id: string | null;
  source_id: string | null;
  integration_enabled: 0 | 1 | null;
  /** May also search Wedge's notes. */
  notes: 0 | 1;
  /** For a key that sends notes in: the only shelf it can write to. */
  shelf: string | null;
}

const SELECT = `SELECT t.id, t.name, t.scope, t.expires_at, t.revoked_at, t.last_used_at, t.created_at, t.created_by, t.integration_id, t.notes, t.shelf,
  i.source_id, i.enabled AS integration_enabled FROM api_tokens t LEFT JOIN integrations i ON i.id = t.integration_id`;

export class TokensRepo {
  constructor(private readonly db: SqlDb) {}

  /** Creates a token and returns the plaintext once. Only its hash is stored. */
  async create(name: string, scope: TokenScope, createdBy: string, expiresAt: string | null, integrationId: string | null = null, extra: { notes?: boolean; shelf?: string | null } = {}) {
    const token = newToken();
    const id = uuidv7();
    await this.db.run(
      "INSERT INTO api_tokens (id, name, token_hash, scope, created_by, created_at, expires_at, integration_id, notes, shelf) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, name, await sha256Hex(token), scope, createdBy, nowIso(), expiresAt, integrationId, extra.notes ? 1 : 0, extra.shelf ?? null],
    );
    return { id, token };
  }

  async verify(raw: string): Promise<TokenRow | null> {
    if (raw.length > 200) return null;
    const row = await this.db.first<TokenRow>(
      `${SELECT} WHERE t.token_hash = ?`,
      [await sha256Hex(raw)],
    );
    if (!row || row.revoked_at) return null;
    if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) return null;
    // Record use at most hourly, to keep D1 writes low.
    if (!row.last_used_at || Date.now() - Date.parse(row.last_used_at) > 3_600_000) {
      await this.db.run("UPDATE api_tokens SET last_used_at = ? WHERE id = ?", [nowIso(), row.id]);
    }
    return row;
  }

  list() {
    return this.db.all<TokenRow>(`${SELECT} ORDER BY t.created_at DESC`);
  }

  async revoke(id: string) {
    return this.db.run("UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL", [nowIso(), id]);
  }
}
