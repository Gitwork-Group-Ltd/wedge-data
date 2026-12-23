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
}

export class TokensRepo {
  constructor(private readonly db: SqlDb) {}

  /** Creates a token and returns the plaintext once. Only its hash is stored. */
  async create(name: string, scope: TokenScope, createdBy: string, expiresAt: string | null) {
    const token = newToken();
    const id = uuidv7();
    await this.db.run(
      "INSERT INTO api_tokens (id, name, token_hash, scope, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [id, name, await sha256Hex(token), scope, createdBy, nowIso(), expiresAt],
    );
    return { id, token };
  }

  async verify(raw: string): Promise<TokenRow | null> {
    if (raw.length > 200) return null;
    const row = await this.db.first<TokenRow>(
      "SELECT id, name, scope, expires_at, revoked_at, last_used_at, created_at, created_by FROM api_tokens WHERE token_hash = ?",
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
    return this.db.all<TokenRow>(
      "SELECT id, name, scope, expires_at, revoked_at, last_used_at, created_at, created_by FROM api_tokens ORDER BY created_at DESC",
    );
  }

  async revoke(id: string) {
    return this.db.run("UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL", [nowIso(), id]);
  }
}
