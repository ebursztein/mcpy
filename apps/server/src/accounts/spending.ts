/**
 * What signed-in people may spend: each their own cap, a key its own when it
 * has one, and those on the default cap one ceiling together. Every paid
 * attempt is counted in each before it runs (SpendTake): no burst of calls
 * goes past any of them.
 */

import type { SpendTake } from "mcpy";
import { giveBack, takeSpend, type BudgetNamespaceLike, type CapWatch } from "../budget.js";

/** The budget object people on the default cap share; "@" keeps it clear of every client name. */
export const SIGNED_IN_BUDGET = "@signed-in";
/** A capped key's own budget object; "/" keeps it clear of every client name too. */
export const keyBudget = (client: string, keyId: string): string => `${client}/${keyId}`;

/** Less than any paid attempt costs: with no more than this left, paid sources are as good as paused. */
export const LEAST_PAID_USD = 0.0005;

/** One budget a paid attempt must fit in. */
export interface Allowance {
  budget: string;
  capUsd: number;
  watch?: CapWatch;
}

/** Without a BUDGET binding, or when it cannot answer, nothing is counted, so nothing paid runs: free sources only. */
export function personSpendLimit(ns: BudgetNamespaceLike | undefined, allowances: readonly Allowance[]): SpendTake {
  return {
    take: async (usd) => {
      if (!ns) return false;
      // One moment for all of it: midnight must not split a take from its giving back.
      const now = new Date();
      const taken: string[] = [];
      let fits = false;
      try {
        for (const a of allowances) {
          if (!(await takeSpend(ns, a.budget, usd, a.capUsd, a.watch, now))) return false;
          taken.push(a.budget);
        }
        fits = true;
        return true;
      } finally {
        if (!fits) await Promise.all(taken.map((budget) => giveBack(ns, budget, usd, now)));
      }
    },
  };
}
