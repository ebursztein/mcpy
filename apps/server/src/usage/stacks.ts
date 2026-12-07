/** Two-way breakdowns of the call log, for stacked charts: calls and cost per (client, day or hour) and tool. */

import { z } from "zod";
import { ALL_CLIENTS, scope, type SqlLike } from "./log.js";

export const CellSchema = z.object({
  /** The bar: a client name, a UTC day or a UTC hour. */
  bar: z.string(),
  /** The stack segment: a tool. */
  part: z.string(),
  calls: z.number().int().min(0),
  cost_usd: z.number().min(0),
});
export type Cell = z.infer<typeof CellSchema>;

/** The SQL that buckets a row's time. */
export const DAY = "strftime('%Y-%m-%d', time / 1000, 'unixepoch')";
export const HOUR = "strftime('%Y-%m-%dT%H:00:00Z', time / 1000, 'unixepoch')";

export function cells(sql: SqlLike, bar: string, since: number, client = ALL_CLIENTS): Cell[] {
  const s = scope(client, since);
  return sql
    .exec(
      `SELECT ${bar} AS bar, tool AS part, COUNT(DISTINCT call_id) AS calls, ROUND(COALESCE(SUM(cost_usd), 0), 6) AS cost_usd
       FROM calls WHERE ${s.where} GROUP BY bar, part ORDER BY bar, part`,
      ...s.bindings,
    )
    .toArray()
    .map((r) => ({ bar: String(r["bar"]), part: String(r["part"]), calls: Number(r["calls"] ?? 0), cost_usd: Number(r["cost_usd"] ?? 0) }));
}

/** Every client's calls and cost by tool, and each day's by tool, since `since`. */
export function stacks(sql: SqlLike, since: number): { client_tool: Cell[]; day_tool: Cell[] } {
  return { client_tool: cells(sql, "client", since), day_tool: cells(sql, DAY, since) };
}
