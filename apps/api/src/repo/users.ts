import type { Role } from "@hub/schema";
import type { SqlDb } from "../lib/db.js";
import { nowIso } from "../lib/ids.js";

export interface UserRow {
  email: string;
  role: Role;
  active: number;
}

export class UsersRepo {
  constructor(private readonly db: SqlDb) {}

  get(email: string) {
    return this.db.first<UserRow>("SELECT email, role, active FROM users WHERE email = ?", [email]);
  }

  /** Looks up a user. While the table is empty, the configured bootstrap email becomes the first admin. */
  async resolve(email: string, bootstrapEmail?: string): Promise<UserRow | null> {
    const u = await this.get(email);
    if (u) return u;
    if (bootstrapEmail && email === bootstrapEmail.toLowerCase()) {
      const count = await this.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM users");
      if ((count?.n ?? 0) === 0) {
        const now = nowIso();
        await this.db.run("INSERT INTO users (email, role, active, created_at, updated_at) VALUES (?, 'admin', 1, ?, ?)", [email, now, now]);
        return { email, role: "admin", active: 1 };
      }
    }
    return null;
  }

  list() {
    return this.db.all<UserRow & { created_at: string }>("SELECT email, role, active, created_at FROM users ORDER BY email");
  }

  async upsert(email: string, role: Role, active: boolean) {
    const now = nowIso();
    await this.db.run(
      `INSERT INTO users (email, role, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET role = excluded.role, active = excluded.active, updated_at = excluded.updated_at`,
      [email.toLowerCase(), role, active ? 1 : 0, now, now],
    );
  }
}
