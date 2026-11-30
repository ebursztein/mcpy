/** The four numbers at the top: today's spend against the cap, calls, cache hits and errors. */

import type { ReactNode } from "react";
import type { Analytics, Me } from "../lib/api";
import { count, inTime, percent, usd } from "../lib/format";

const Tile = ({ label, value, note, children }: { label: string; value: string; note?: string; children?: ReactNode }) => (
  <div className="rounded-xl bg-primary p-4 sm:p-5 shadow-xs ring-1 ring-secondary">
    <p className="text-sm font-medium text-tertiary">{label}</p>
    <p className="mt-1 text-display-xs font-semibold text-primary">{value}</p>
    {children}
    {note && <p className="mt-1 text-sm text-tertiary">{note}</p>}
  </div>
);

export function BudgetMeter({ budget }: { budget: Me["budget"] }) {
  const share = budget.cap_usd ? Math.min(1, budget.spent_usd / budget.cap_usd) : 1;
  return (
    <div role="meter" aria-label="Today's budget used" aria-valuemin={0} aria-valuemax={budget.cap_usd} aria-valuenow={budget.spent_usd} className="mt-2 h-2 overflow-hidden rounded-full bg-quaternary">
      <div className={`h-full rounded-full ${share >= 1 ? "bg-error-solid" : share >= 0.8 ? "bg-warning-solid" : "bg-brand-solid"}`} style={{ width: `${share * 100}%` }} />
    </div>
  );
}

export function budgetNote(budget: Me["budget"]): string {
  if (budget.everyone_paused) return `Paid sources are paused for everyone; back in ${inTime(budget.resets_in_seconds)}`;
  if (budget.spent_usd >= budget.cap_usd) return `Paid sources are paused; back in ${inTime(budget.resets_in_seconds)}`;
  return `Resets in ${inTime(budget.resets_in_seconds)}`;
}

export function Tiles({ totals, budget }: { totals: Analytics["totals"]; budget?: Me["budget"] }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
      {budget ? (
        <Tile label="Spent today" value={`${usd(budget.spent_usd)} of ${usd(budget.cap_usd)}`} note={budgetNote(budget)}>
          <BudgetMeter budget={budget} />
        </Tile>
      ) : (
        <Tile label="Spent" value={usd(totals.cost_usd)} note={`${count(totals.paid_calls)} paid calls`} />
      )}
      <Tile label="Calls" value={count(totals.calls)} note={`${usd(totals.cost_usd)} in this period`} />
      <Tile label="Cache hit rate" value={percent(totals.cache_hit_rate)} note={`${count(totals.cache_hits)} answered from the cache`} />
      <Tile label="Errors" value={count(totals.errors)} note={totals.calls ? `${percent(totals.errors / totals.calls)} of calls` : "No calls yet"} />
    </div>
  );
}
