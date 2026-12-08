/** The four numbers at the top: spend, calls, cache hits and errors, over the period and today. */

import type { ReactNode } from "react";
import type { Me, Totals } from "../lib/api";
import { count, inTime, share, usd } from "../lib/format";

/** The period's number, and today's under it; the period being today, only that. */
function Tile({ label, period, today, children }: { label: string; period?: { value: string; note?: string }; today: { value: string; note?: string }; children?: ReactNode }) {
  const main = period ?? today;
  return (
    <div className="flex flex-col rounded-xl bg-primary p-4 shadow-xs ring-1 ring-secondary sm:p-5">
      <p className="text-sm font-medium text-tertiary">{label}</p>
      <p className="mt-1 text-display-xs font-semibold text-primary">{main.value}</p>
      {main.note && <p className="text-sm text-tertiary">{main.note}</p>}
      {period && (
        <p className="mt-auto pt-2 text-sm text-secondary">
          <span className="text-tertiary">Today </span>
          <span className="font-semibold">{today.value}</span>
          {today.note && <span className="text-tertiary"> {today.note}</span>}
        </p>
      )}
      {children}
    </div>
  );
}

export function BudgetMeter({ budget }: { budget: Me["budget"] }) {
  const used = budget.cap_usd ? Math.min(1, budget.spent_usd / budget.cap_usd) : 1;
  return (
    <div role="meter" aria-label="Today's budget used" aria-valuemin={0} aria-valuemax={budget.cap_usd} aria-valuenow={budget.spent_usd} className="mt-2 h-2 overflow-hidden rounded-full bg-quaternary">
      <div className={`h-full rounded-full ${budget.paused ? "bg-error-solid" : used >= 0.8 ? "bg-warning-solid" : "bg-brand-solid"}`} style={{ width: `${used * 100}%` }} />
    </div>
  );
}

export function budgetNote(budget: Me["budget"]): string {
  if (budget.everyone_paused) return `Paid sources are paused for everyone; back in ${inTime(budget.resets_in_seconds)}`;
  // With a per-call fee, a spent budget stops every call, not only the paid ones.
  if (budget.paused) return `${budget.call_fee_usd > 0 ? "Calls are" : "Paid sources are"} paused; back in ${inTime(budget.resets_in_seconds)}`;
  return `Resets in ${inTime(budget.resets_in_seconds)}, at 00:00 UTC`;
}

interface Numbers {
  value: string;
  note?: string;
}

/** What paid calls cost, and the per-call fees beside it when there were any. */
const spentNote = (t: Totals) => `on ${count(t.paid_calls)} paid calls${t.fee_usd > 0 ? `, plus ${usd(t.fee_usd)} in call fees` : ""}`;
const spent = (t: Totals): Numbers => ({ value: usd(t.cost_usd + t.fee_usd), note: spentNote(t) });
const calls = (t: Totals): Numbers => ({ value: count(t.calls) });
const hits = (t: Totals): Numbers => ({ value: share(t.cache_hits, t.calls), note: `${count(t.cache_hits)} from the cache` });
const errors = (t: Totals): Numbers => ({ value: count(t.errors), note: `${share(t.errors, t.calls)} of calls` });

/** `period`: "Last 7 days"; undefined when the period is today. `budget`: one's own, when all of one's usage is shown. */
export function Tiles({ period, totals, today, budget }: { period?: string; totals: Totals; today: Totals; budget?: Me["budget"] }) {
  const tile = (of: (t: Totals) => Numbers) => ({ today: of(today), ...(period ? { period: of(totals) } : {}) });
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
      <Tile
        label={`Spent${period ? `, ${period.toLowerCase()}` : " today"}`}
        {...tile(spent)}
        {...(budget ? { today: { value: `${usd(budget.spent_usd)} of ${usd(budget.cap_usd)}`, ...(period ? {} : { note: spentNote(today) }) } } : {})}
      >
        {budget && (
          <>
            <BudgetMeter budget={budget} />
            <p className="mt-1 text-sm text-tertiary">{budgetNote(budget)}</p>
          </>
        )}
      </Tile>
      <Tile label="Calls" {...tile(calls)} />
      <Tile label="Cache hit rate" {...tile(hits)} />
      <Tile label="Errors" {...tile(errors)} />
    </div>
  );
}
