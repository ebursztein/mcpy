/** The analytics answer, shaped for the charts. Times are UTC, as days and caps are. */

import type { Analytics, Cell, Group } from "./api";
import { count, toolLabel, usd } from "./format";
import { FAMILIES, FAMILY_LABEL, familyColor, familyOf, inStackOrder, toolColor } from "./tools";
import type { Series } from "../charts/charts";
import type { TableView } from "../charts/card";

const HOUR_MS = 3_600_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Every hour of the day asked, or every day of the period: one with no calls is a gap, not a missing bar. */
export function timeline(since: string, days: number, now = Date.now()): { bars: string[]; labels: string[] } {
  const start = Date.parse(since);
  if (days === 1) {
    const hours = Math.max(1, Math.floor((now - start) / HOUR_MS) + 1);
    const bars = Array.from({ length: Math.min(24, hours) }, (_, i) => new Date(start + i * HOUR_MS).toISOString().replace(".000Z", "Z"));
    return { bars, labels: bars.map((b) => b.slice(11, 16)) };
  }
  const bars = Array.from({ length: days }, (_, i) => new Date(start + i * 24 * HOUR_MS).toISOString().slice(0, 10));
  return { bars, labels: bars.map((b) => `${MONTHS[Number(b.slice(5, 7)) - 1]} ${Number(b.slice(8))}`) };
}

export function stack(cells: Cell[], bars: string[], value: (c: Cell) => number): Series[] {
  const at = new Map(cells.map((c) => [`${c.bar}|${c.part}`, value(c)]));
  return inStackOrder(cells.map((c) => c.part))
    .map((tool) => ({ name: toolLabel(tool), color: toolColor(tool), data: bars.map((b) => at.get(`${b}|${tool}`) ?? 0) }))
    .filter((s) => s.data.some((v) => v > 0));
}

export function byFamily(groups: Group[], value: (g: Group) => number) {
  return FAMILIES.map((f) => ({ name: FAMILY_LABEL[f], color: familyColor(f), value: groups.filter((g) => familyOf(g.key) === f).reduce((s, g) => s + value(g), 0) })).filter((s) => s.value > 0);
}

export function byTool(groups: Group[], value: (g: Group) => number) {
  return inStackOrder(groups.map((g) => g.key))
    .map((tool) => ({ name: toolLabel(tool), color: toolColor(tool), value: groups.filter((g) => g.key === tool).reduce((s, g) => s + value(g), 0) }))
    .filter((s) => s.value > 0);
}

export const groupTable = (name: string, groups: Group[], label: (key: string) => string = (k) => k): TableView => ({
  head: [name, "Calls", "Cost"],
  rows: groups.map((g) => [label(g.key), count(g.calls), usd(g.cost_usd)]),
});

export function timeTable(a: Analytics, bars: string[], labels: string[]): TableView {
  return {
    head: ["When (UTC)", "Calls", "Cost"],
    rows: bars.map((b, i) => {
      const cells = a.by_time_tool.filter((c) => c.bar === b);
      return [labels[i] ?? b, count(cells.reduce((s, c) => s + c.calls, 0)), usd(cells.reduce((s, c) => s + c.cost_usd, 0))];
    }),
  };
}
