/** What the website's analytics page draws for one client: totals, time x tool, top sites, and each key's cost. */

import { z } from "zod";
import { groupBy, periodStart, summarize, type SqlLike } from "./log.js";
import { CellSchema, cells, DAY, HOUR } from "./stacks.js";
import { GroupSchema, RETENTION_DAYS, TotalsSchema } from "./schema.js";

const TOP_SITES = 15;

export const AnalyticsInputSchema = z.strictObject({ days: z.number().int().min(1).max(RETENTION_DAYS).default(1) });

export const AnalyticsSchema = z.object({
  since: z.string(),
  totals: TotalsSchema,
  /** bar: the UTC hour (one day asked) or day; part: the tool. */
  by_time_tool: z.array(CellSchema),
  by_tool: z.array(GroupSchema),
  /** Busiest first. */
  top_sites: z.array(GroupSchema),
  /** key: the key's label or the connected app's name. */
  by_key: z.array(GroupSchema),
});
export type Analytics = z.infer<typeof AnalyticsSchema>;

export function analytics(sql: SqlLike, client: string, days: number, now: number): Analytics {
  const since = periodStart(now, days);
  const { totals, by_tool } = summarize(sql, client, since);
  return {
    since: new Date(since).toISOString(),
    totals,
    by_time_tool: cells(sql, days === 1 ? HOUR : DAY, since, client),
    by_tool,
    top_sites: groupBy(sql, "domain", client, since, "calls DESC, cost_usd DESC", TOP_SITES),
    by_key: groupBy(sql, "key_label", client, since),
  };
}
