/**
 * Storage interface. Repos depend on SqlDb, not on D1, so a Postgres adapter can
 * replace D1Adapter later (placeholders and json_each would need translating).
 */
import { count } from "./tally.js";

export type Param = string | number | null;
export interface Stmt {
  sql: string;
  params?: Param[];
}

export interface SqlDb {
  all<T = Record<string, unknown>>(sql: string, params?: Param[]): Promise<T[]>;
  first<T = Record<string, unknown>>(sql: string, params?: Param[]): Promise<T | null>;
  run(sql: string, params?: Param[]): Promise<{ changes: number }>;
  /** Runs all statements in one transaction. All succeed or none do. */
  batch(stmts: Stmt[]): Promise<void>;
}

export class D1Adapter implements SqlDb {
  constructor(private readonly db: D1Database) {}

  private bind(sql: string, params: Param[] = []) {
    return this.db.prepare(sql).bind(...params);
  }

  async all<T>(sql: string, params?: Param[]): Promise<T[]> {
    const r = await this.bind(sql, params).all<T>();
    count(r.meta);
    return r.results ?? [];
  }

  async first<T>(sql: string, params?: Param[]): Promise<T | null> {
    // D1's own first() doesn't say what it read.
    return (await this.all<T>(sql, params))[0] ?? null;
  }

  async run(sql: string, params?: Param[]): Promise<{ changes: number }> {
    const r = await this.bind(sql, params).run();
    count(r.meta);
    return { changes: r.meta?.changes ?? 0 };
  }

  async batch(stmts: Stmt[]): Promise<void> {
    if (stmts.length === 0) return;
    for (const r of await this.db.batch(stmts.map((s) => this.bind(s.sql, s.params)))) count(r.meta);
  }
}
