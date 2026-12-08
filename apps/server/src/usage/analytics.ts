/** What the website's analytics page draws: totals, time x tool, top sites, and each key's cost. Read from the running totals. */

import { z } from "zod";
import { ALL_CLIENTS, periodStart, type SqlLike } from "./log.js";
import { byKey, bySite, byTime, byTool, type GroupRow, type Scope } from "./rollup.js";
import { CellSchema } from "./stacks.js";
import { GroupSchema, TotalsSchema, type AnalyticsInput, type Group } from "./schema.js";

const TOP_SITES = 15;

export const AnalyticsSchema = z.object({
  since: z.string(),
  totals: TotalsSchema,
  /** The same, for the UTC day so far. */
  today: TotalsSchema,
  /** bar: the UTC hour (one day asked) or day; part: the tool. */
  by_time_tool: z.array(CellSchema),
  by_tool: z.array(GroupSchema),
  /** Busiest first. */
  top_sites: z.array(GroupSchema),
  /** Every key of the client's, whichever is asked for: what to choose from. */
  by_key: z.array(GroupSchema),
});
export type Analytics = z.infer<typeof AnalyticsSchema>;

/** What each key or app did in the kept history; last_used_at to the hour. */
export const KeyUsageSchema = z.object({ key: z.string(), calls: z.number().int().min(0), cost_usd: z.number().min(0), last_used_at: z.number() });
export type KeyUsage = z.infer<typeof KeyUsageSchema>;

export const keyUsage = (sql: SqlLike, client: string): KeyUsage[] => byKey(sql, { client, since: 0 }).map(({ key, calls, cost_usd, last_at }) => ({ key, calls, cost_usd, last_used_at: last_at }));

function totalsOf(tools: readonly GroupRow[]): Analytics["totals"] {
  const sum = (of: (g: GroupRow) => number) => tools.reduce((n, g) => n + of(g), 0);
  const calls = sum((g) => g.calls);
  const hits = sum((g) => g.cache_hits);
  return {
    key: "all",
    calls,
    paid_calls: sum((g) => g.paid_calls),
    cache_hits: hits,
    errors: sum((g) => g.errors),
    cost_usd: Math.round(sum((g) => g.cost_usd) * 1e6) / 1e6,
    fee_usd: Math.round(sum((g) => g.fee_usd) * 1e6) / 1e6,
    avg_ms: calls ? Math.round(sum((g) => g.avg_ms * g.calls) / calls) : 0,
    cache_hit_rate: calls ? Math.round((hits / calls) * 1_000) / 1_000 : 0,
    max_ms: Math.max(0, ...tools.map((g) => g.max_ms)),
  };
}

const group = ({ max_ms: _max, last_at: _last, ...g }: GroupRow): Group => g;

export function analytics(sql: SqlLike, client: string, { days, key_label }: AnalyticsInput, now: number): Analytics {
  const since = periodStart(now, days);
  const whose: Scope = { since, ...(client === ALL_CLIENTS ? {} : { client }) };
  const scope: Scope = { ...whose, ...(key_label === undefined ? {} : { key: key_label }) };
  const tools = byTool(sql, scope);
  return {
    since: new Date(since).toISOString(),
    totals: totalsOf(tools),
    today: days === 1 ? totalsOf(tools) : totalsOf(byTool(sql, { ...scope, since: periodStart(now, 1) })),
    by_time_tool: byTime(sql, scope, days > 1),
    by_tool: tools.map(group),
    top_sites: bySite(sql, scope, TOP_SITES).map(group),
    by_key: byKey(sql, whose).map(group),
  };
}
