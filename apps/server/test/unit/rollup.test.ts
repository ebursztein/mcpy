/** The running totals say what counting the log would, however the rows came in. */

import { describe, expect, it } from "vitest";
import { analytics, keyUsage } from "../../src/usage/analytics.js";
import { ALL_CLIENTS, insertRows, migrate, moveRows, periodStart, readLog, summarize } from "../../src/usage/log.js";
import { UsageLogInputSchema, type CallRow } from "../../src/usage/schema.js";
import { memorySql } from "./harness.js";

const NOW = Date.parse("2026-11-30T15:30:00Z");
const TOOLS = ["fetch", "search", "shopping", "crypto_coin"] as const;
const SITES = ["a.example", "b.example", undefined];

/** Deterministic variety: calls of one to three rows over ten days. */
function calls(n: number): CallRow[][] {
  let seed = 7;
  const next = (max: number) => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % max;
  return Array.from({ length: n }, (_, i) => {
    const time = new Date(NOW - next(10 * 86_400_000)).toISOString();
    const tool = TOOLS[next(4)]!;
    const label = [undefined, "claude", "script"][next(3)];
    return Array.from({ length: tool === "shopping" ? 3 : 1 }, (_, j): CallRow => {
      const domain = SITES[(next(3) + j) % 3];
      return { time, client: ["elie", "cardy"][i % 2]!, ...(label ? { key_label: label } : {}), call_id: `c${i}`, tool, ...(domain ? { domain } : {}), args: {}, status: (["ok", "error", "failed", "empty"] as const)[next(4)]!, cache_hit: next(3) === 0, duration_ms: next(5_000), cost_usd: next(2) ? 0 : next(100) / 10_000 };
    });
  });
}
const total = ({ calls: c, paid_calls, cache_hits, errors, cost_usd, max_ms }: ReturnType<typeof analytics>["totals"]) => ({ calls: c, paid_calls, cache_hits, errors, cost_usd, max_ms });
const groups = (g: { key: string; calls: number; paid_calls: number; cache_hits: number; errors: number; cost_usd: number }[]) => g.map(({ key, calls: c, paid_calls, cache_hits, errors, cost_usd }) => [key, c, paid_calls, cache_hits, errors, cost_usd]).sort();

function same(sql: ReturnType<typeof memorySql>, client: string, days: number) {
  const a = analytics(sql, client, { days }, NOW);
  const s = summarize(sql, client, periodStart(NOW, days));
  expect(total(a.totals)).toEqual(total(s.totals));
  expect(groups(a.by_tool)).toEqual(groups(s.by_tool));
  expect(groups(a.top_sites)).toEqual(groups(s.by_domain));
}

describe("the running totals", () => {
  it("match the log, for one client and for all, over a day, a week and a month", () => {
    const sql = memorySql();
    migrate(sql);
    for (const rows of calls(400)) insertRows(sql, rows, NOW);
    for (const client of ["elie", "cardy", ALL_CLIENTS]) for (const days of [1, 7, 30]) same(sql, client, days);
  });

  it("are built from a log that had none, and only once", () => {
    const sql = memorySql();
    migrate(sql);
    for (const rows of calls(300)) insertRows(sql, rows, NOW);
    sql.exec("DROP TABLE usage_hours");
    sql.exec("DROP TABLE usage_sites");
    migrate(sql);
    migrate(sql);
    same(sql, ALL_CLIENTS, 30);
    for (const rows of calls(10)) insertRows(sql, rows.map((r) => ({ ...r, call_id: `x${r.call_id}` })), NOW);
    same(sql, "elie", 30);
  });

  it("follow a client's calls when they are moved, into a client that has some of its own", () => {
    const sql = memorySql();
    migrate(sql);
    for (const rows of calls(300)) insertRows(sql, rows, NOW);
    moveRows(sql, "cardy", "elie");
    same(sql, "elie", 30);
    expect(analytics(sql, "cardy", { days: 30 }, NOW).totals.calls).toBe(0);
    expect(keyUsage(sql, "elie").map((k) => k.key).sort()).toEqual(["cardy", "cardy-claude", "cardy-script", "claude", "script"]);
  });

  it("answer for one key, and still list every key to choose from", () => {
    const sql = memorySql();
    migrate(sql);
    for (const rows of calls(300)) insertRows(sql, rows, NOW);
    const all = analytics(sql, "elie", { days: 30 }, NOW);
    const one = analytics(sql, "elie", { days: 30, key_label: "claude" }, NOW);
    expect(one.by_key).toEqual(all.by_key);
    expect(one.totals.calls).toBe(all.by_key.find((k) => k.key === "claude")!.calls);
    expect(one.today).toEqual(analytics(sql, "elie", { days: 1, key_label: "claude" }, NOW).totals);
    expect(one.by_time_tool.reduce((n, c) => n + c.calls, 0)).toBe(one.totals.calls);
  });

  it("forget what the log forgot", () => {
    const sql = memorySql();
    migrate(sql);
    for (const rows of calls(50)) insertRows(sql, rows, NOW);
    insertRows(sql, calls(1)[0]!.map((r) => ({ ...r, call_id: "late", time: new Date(NOW + 60 * 86_400_000).toISOString() })), NOW + 60 * 86_400_000);
    expect(keyUsage(sql, "elie").reduce((n, k) => n + k.calls, 0)).toBeLessThanOrEqual(1);
  });
});

describe("a month of a busy log", () => {
  it("is read without scanning the calls, and its newest rows without sorting them", () => {
    const sql = memorySql();
    migrate(sql);
    for (const rows of calls(50)) insertRows(sql, rows, NOW);
    const queries: string[] = [];
    const watched = { exec: (q: string, ...b: unknown[]) => (queries.push(q), sql.exec(q, ...b)) };
    analytics(watched, "elie", { days: 30 }, NOW);
    expect(queries.filter((q) => /FROM calls\b/.test(q))).toEqual([]);
    queries.length = 0;
    readLog(watched, "elie", UsageLogInputSchema.parse({}), NOW);
    const plan = sql.exec(`EXPLAIN QUERY PLAN ${queries[0]!}`, "elie", 0, 51).toArray().map((r) => String(r["detail"])).join("; ");
    expect(plan).not.toContain("USE TEMP B-TREE");
  });
});
