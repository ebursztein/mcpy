/**
 * Running totals of the call log, kept as rows arrive: per hour and tool, and
 * per day and site, each by client and key. The website reads these, a few
 * hundred rows, where counting the log itself means every call of a month.
 * Built from the log the first time, so they cover its whole history.
 */

import { RETENTION_DAYS, type CallRow, type Group } from "./schema.js";
import type { SqlLike } from "./log.js";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** One totals table: what a row is kept per, and the SQL that says it for a call. */
interface Rollup {
  table: string;
  /** The bucket of time, in milliseconds. */
  step: number;
  part: "tool" | "domain";
}
const HOURS: Rollup = { table: "usage_hours", step: HOUR_MS, part: "tool" };
const SITES: Rollup = { table: "usage_sites", step: DAY_MS, part: "domain" };
const ROLLUPS = [HOURS, SITES];

const SUMS = ["calls", "paid_calls", "cache_hits", "errors", "cost_usd", "fee_usd", "duration_ms", "rows"] as const;
const MERGE = `ON CONFLICT DO UPDATE SET ${SUMS.map((s) => `${s} = ${s} + excluded.${s}`).join(", ")}, max_ms = MAX(max_ms, excluded.max_ms)`;
const COLUMNS = `client, key_label, at, part, ${SUMS.join(", ")}, max_ms`;

/** Create the totals; the first time, from what the log holds. */
export function migrateRollups(sql: SqlLike): void {
  const have = new Set(sql.exec("SELECT name FROM sqlite_master WHERE type = 'table'").toArray().map((r) => String(r["name"])));
  for (const { table, step, part } of ROLLUPS) {
    if (have.has(table)) {
      // Fees came after the totals first shipped: earlier calls had none.
      const columns = new Set(sql.exec(`PRAGMA table_info(${table})`).toArray().map((c) => String(c["name"])));
      if (!columns.has("fee_usd")) sql.exec(`ALTER TABLE ${table} ADD COLUMN fee_usd REAL NOT NULL DEFAULT 0`);
      continue;
    }
    sql.exec(
      `CREATE TABLE ${table} (client TEXT NOT NULL, key_label TEXT NOT NULL, at INTEGER NOT NULL, part TEXT NOT NULL,
        calls INTEGER NOT NULL, paid_calls INTEGER NOT NULL, cache_hits INTEGER NOT NULL, errors INTEGER NOT NULL, cost_usd REAL NOT NULL,
        fee_usd REAL NOT NULL DEFAULT 0, duration_ms INTEGER NOT NULL, rows INTEGER NOT NULL, max_ms INTEGER NOT NULL, PRIMARY KEY (client, at, key_label, part)) WITHOUT ROWID`,
    );
    sql.exec(
      `INSERT INTO ${table} (${COLUMNS})
       SELECT client, COALESCE(key_label, ''), time / ${step} * ${step} AS bucket, ${part}, COUNT(DISTINCT call_id), COUNT(DISTINCT CASE WHEN cost_usd > 0 THEN call_id END),
         COUNT(DISTINCT CASE WHEN cache_hit = 1 THEN call_id END), SUM(CASE WHEN status IN ('error', 'failed') THEN 1 ELSE 0 END), SUM(cost_usd), SUM(fee_usd), SUM(duration_ms), COUNT(*), MAX(duration_ms)
       FROM calls WHERE ${part} IS NOT NULL GROUP BY client, COALESCE(key_label, ''), bucket, ${part}`,
    );
  }
}

/** Add a call's rows; every row of a call comes in one go, so a call is counted once in each total. */
export function addToRollups(sql: SqlLike, rows: readonly CallRow[]): void {
  for (const { table, step, part } of ROLLUPS) {
    const seen = new Set<string>();
    const first = (kind: string, r: CallRow) => {
      const id = `${kind}|${r.call_id}|${r[part]}`;
      return seen.has(id) ? 0 : (seen.add(id), 1);
    };
    for (const r of rows) {
      const value = r[part];
      if (value === undefined) continue;
      const at = Math.floor(Date.parse(r.time) / step) * step;
      sql.exec(
        `INSERT INTO ${table} (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?) ${MERGE}`,
        r.client, r.key_label ?? "", at, value, first("call", r), r.cost_usd > 0 ? first("paid", r) : 0, r.cache_hit ? first("hit", r) : 0,
        r.status === "error" || r.status === "failed" ? 1 : 0, r.cost_usd, r.fee_usd ?? 0, r.duration_ms, r.duration_ms,
      );
    }
  }
}

/** Drop what the log no longer holds: whole buckets only. */
export function trimRollups(sql: SqlLike, now: number): void {
  for (const { table, step } of ROLLUPS) sql.exec(`DELETE FROM ${table} WHERE at < ?`, now - RETENTION_DAYS * DAY_MS - step);
}

/** File `from`'s totals under `to`, as moveRows files its calls. */
export function moveRollups(sql: SqlLike, from: string, to: string): void {
  const label = "CASE WHEN key_label = '' THEN client ELSE substr(client || '-' || key_label, 1, 64) END";
  for (const { table } of ROLLUPS) {
    sql.exec(`INSERT INTO ${table} (${COLUMNS}) SELECT ?, ${label}, at, part, ${SUMS.join(", ")}, max_ms FROM ${table} WHERE client = ? ${MERGE}`, to, from);
    sql.exec(`DELETE FROM ${table} WHERE client = ?`, from);
  }
}

/** File one key's totals under another client, as moveKeyRows files its calls. */
export function moveKeyRollups(sql: SqlLike, from: string, key: string, to: string): void {
  for (const { table } of ROLLUPS) {
    sql.exec(`INSERT INTO ${table} (${COLUMNS}) SELECT ?, key_label, at, part, ${SUMS.join(", ")}, max_ms FROM ${table} WHERE client = ? AND key_label = ? ${MERGE}`, to, from, key);
    sql.exec(`DELETE FROM ${table} WHERE client = ? AND key_label = ?`, from, key);
  }
}

export interface Scope {
  /** Undefined: every client. */
  client?: string;
  /** Undefined: every key. */
  key?: string;
  since: number;
}

const GROUP = `SUM(calls) AS calls, SUM(paid_calls) AS paid_calls, SUM(cache_hits) AS cache_hits, SUM(errors) AS errors, ROUND(SUM(cost_usd), 6) AS cost_usd, ROUND(SUM(fee_usd), 6) AS fee_usd,
  CAST(SUM(duration_ms) / SUM(rows) AS INTEGER) AS avg_ms, MAX(max_ms) AS max_ms, MAX(at) AS last_at`;

function read(sql: SqlLike, table: string, by: string, { client, key, since }: Scope, tail = ""): Record<string, unknown>[] {
  const where = ["at >= ?", ...(client === undefined ? [] : ["client = ?"]), ...(key === undefined ? [] : ["key_label = ?"])];
  const bindings = [since, ...(client === undefined ? [] : [client]), ...(key === undefined ? [] : [key])];
  return sql.exec(`SELECT ${by}, ${GROUP} FROM ${table} WHERE ${where.join(" AND ")} GROUP BY 1${by.includes(" AS part") ? ", 2" : ""} ${tail}`, ...bindings).toArray();
}

export type GroupRow = Group & { max_ms: number; last_at: number };
const toRow = (r: Record<string, unknown>): GroupRow => {
  const n = (k: string) => Number(r[k] ?? 0);
  return { key: String(r["key"] ?? ""), calls: n("calls"), paid_calls: n("paid_calls"), cache_hits: n("cache_hits"), errors: n("errors"), cost_usd: n("cost_usd"), fee_usd: n("fee_usd"), avg_ms: n("avg_ms"), max_ms: n("max_ms"), last_at: n("last_at") };
};

export const byTool = (sql: SqlLike, scope: Scope): GroupRow[] => read(sql, HOURS.table, "part AS key", scope, "ORDER BY cost_usd DESC, calls DESC").map(toRow);
export const byKey = (sql: SqlLike, scope: Scope): GroupRow[] => read(sql, HOURS.table, "key_label AS key", scope, "ORDER BY cost_usd DESC, calls DESC").map(toRow).filter((g) => g.key !== "");
export const bySite = (sql: SqlLike, scope: Scope, limit: number): GroupRow[] => read(sql, SITES.table, "part AS key", scope, `ORDER BY calls DESC, cost_usd DESC LIMIT ${limit}`).map(toRow);

/** Calls and cost of each hour (or day) and tool; `bar` is the bucket's start, as ISO text. */
export function byTime(sql: SqlLike, scope: Scope, daily: boolean): { bar: string; part: string; calls: number; cost_usd: number }[] {
  const text = daily ? "strftime('%Y-%m-%d', at / 1000, 'unixepoch')" : "strftime('%Y-%m-%dT%H:00:00Z', at / 1000, 'unixepoch')";
  return read(sql, HOURS.table, `${text} AS bar, part AS part`, scope, "ORDER BY bar, part").map((r) => ({ bar: String(r["bar"]), part: String(r["part"]), calls: Number(r["calls"]), cost_usd: Number(r["cost_usd"]) }));
}
