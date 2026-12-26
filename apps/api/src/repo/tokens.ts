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
  /** What it was made for, such as foundry. */
  platform: string | null;
  /** Set when an assistant got this key by someone signing in. False once that person loses access. */
  owner_active: 0 | 1 | null;
  signed_in: 0 | 1;
}

const SELECT = `SELECT t.id, t.name, t.scope, t.expires_at, t.revoked_at, t.last_used_at, t.created_at, t.created_by, t.integration_id, t.notes, t.shelf, t.platform,
  i.source_id, i.enabled AS integration_enabled, g.token_id IS NOT NULL AS signed_in, u.active AS owner_active, g.expires_at AS grant_expires_at
  FROM api_tokens t LEFT JOIN integrations i ON i.id = t.integration_id LEFT JOIN signin_grants g ON g.token_id = t.id LEFT JOIN users u ON u.email = g.email`;

export class TokensRepo {
  constructor(private readonly db: SqlDb) {}

  /** Creates a token and returns the plaintext once. Only its hash is stored. */
  async create(name: string, scope: TokenScope, createdBy: string, expiresAt: string | null, integrationId: string | null = null, extra: { notes?: boolean; shelf?: string | null; platform?: string | null } = {}) {
    const token = newToken();
    const id = uuidv7();
    await this.db.run(
      "INSERT INTO api_tokens (id, name, token_hash, scope, created_by, created_at, expires_at, integration_id, notes, shelf, platform) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, name, await sha256Hex(token), scope, createdBy, nowIso(), expiresAt, integrationId, extra.notes ? 1 : 0, extra.shelf ?? null, extra.platform ?? null],
    );
    return { id, token };
  }

  async verify(raw: string): Promise<TokenRow | null> {
    if (raw.length > 200) return null;
    const row = await this.db.first<TokenRow>(
      `${SELECT} WHERE t.token_hash = ?`,
      [await sha256Hex(raw)],
    );
    if (!row || row.revoked_at || (row.signed_in && !row.owner_active)) return null;
    if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) return null;
    // Record use at most hourly, to keep D1 writes low.
    if (!row.last_used_at || Date.now() - Date.parse(row.last_used_at) > 3_600_000) {
      await this.db.run("UPDATE api_tokens SET last_used_at = ? WHERE id = ?", [nowIso(), row.id]);
    }
    return row;
  }

  async list() {
    // A signed-in assistant's key is renewed every few hours. What matters is when the sign-in runs out.
    return (await this.db.all<TokenRow & { grant_expires_at: string | null }>(`${SELECT} ORDER BY t.created_at DESC`)).map(({ grant_expires_at, ...t }) => ({ ...t, expires_at: grant_expires_at ?? t.expires_at }));
  }

  /** Which platforms have a key, and when each last used one. No names or keys, so any signed-in person may see it. */
  async platforms() {
    return this.db.all<{ platform: string; keys: number; last_used_at: string | null }>(
      `SELECT COALESCE(t.platform, 'code') AS platform, COUNT(*) AS keys, MAX(t.last_used_at) AS last_used_at FROM api_tokens t LEFT JOIN signin_grants g ON g.token_id = t.id
       WHERE t.scope IN ('read_api','intake') AND t.revoked_at IS NULL AND (COALESCE(g.expires_at, t.expires_at) IS NULL OR COALESCE(g.expires_at, t.expires_at) > ?) GROUP BY 1`, [nowIso()]);
  }

  async revoke(id: string) {
    return this.db.run("UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL", [nowIso(), id]);
  }
}
