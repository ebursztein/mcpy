/** D1 over an in-memory node:sqlite database: the calls Better Auth's D1 dialect and src/accounts make. */

import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export const MIGRATIONS = fileURLToPath(new URL("../../migrations/", import.meta.url));

class Statement {
  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
    private readonly args: unknown[] = [],
  ) {}

  bind(...args: unknown[]): Statement {
    // D1 refuses undefined, and stores booleans as 0 or 1.
    for (const a of args) if (a === undefined) throw new Error("D1_TYPE_ERROR: Type 'undefined' not supported");
    return new Statement(this.db, this.sql, args.map((a) => (typeof a === "boolean" ? Number(a) : a)));
  }

  run_() {
    const statement = this.db.prepare(this.sql);
    const reads = statement.columns().length > 0;
    const results = reads ? (statement.all(...(this.args as never[])) as Record<string, unknown>[]).map((r) => ({ ...r })) : [];
    const ran = reads ? undefined : statement.run(...(this.args as never[]));
    const changes = ran ? Number(ran.changes) : Number((this.db.prepare("SELECT changes() AS n").get() as { n: number }).n);
    return { success: true as const, results, meta: { changes, last_row_id: Number(ran?.lastInsertRowid ?? 0), duration: 0 } };
  }

  async all() {
    return this.run_();
  }
  async run() {
    return this.run_();
  }
  async first(column?: string) {
    const [row] = this.run_().results;
    return row === undefined ? null : column ? row[column] : row;
  }
}

export type MemoryD1 = D1Database & { sqlite: DatabaseSync };

export function memoryD1(): MemoryD1 {
  const sqlite = new DatabaseSync(":memory:");
  return {
    sqlite,
    prepare: (sql: string) => new Statement(sqlite, sql),
    // One transaction, as D1's batch is.
    async batch(statements: Statement[]) {
      sqlite.exec("BEGIN");
      try {
        const out = statements.map((s) => s.run_());
        sqlite.exec("COMMIT");
        return out;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
  } as unknown as MemoryD1;
}

/** A database with every committed migration applied. */
export function accountsDb(): MemoryD1 {
  const d1 = memoryD1();
  for (const file of readdirSync(MIGRATIONS).sort()) d1.sqlite.exec(readFileSync(MIGRATIONS + file, "utf8"));
  return d1;
}
