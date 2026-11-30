/**
 * What signed-in people may spend: each their own cap, and those on the
 * default cap one ceiling together. Anyone may sign in, so every paid attempt
 * is counted before it runs (SpendTake): no burst of calls goes past either.
 */

import type { SpendTake } from "mcpy";
import { giveBack, takeSpend, type BudgetNamespaceLike, type CapWatch } from "../budget.js";

/** The budget object people on the default cap share; "@" keeps it clear of every client name. */
export const SIGNED_IN_BUDGET = "@signed-in";

/** Less than any paid attempt costs: with no more than this left, paid sources are as good as paused. */
export const LEAST_PAID_USD = 0.0005;

export interface PersonLimits {
  name: string;
  capUsd: number;
  /** Undefined: not under the ceiling (an admin, or someone whose cap an admin set). */
  ceilingUsd?: number;
  ceilingWatch?: CapWatch;
}

/** Without a BUDGET binding, or when it cannot answer, nothing is counted, so nothing paid runs: free sources only. */
export function personSpendLimit(ns: BudgetNamespaceLike | undefined, limits: PersonLimits): SpendTake {
  return {
    take: async (usd) => {
      if (!ns) return false;
      // One moment for all of it: midnight must not split a take from its giving back.
      const now = new Date();
      if (!(await takeSpend(ns, limits.name, usd, limits.capUsd, undefined, now))) return false;
      if (limits.ceilingUsd === undefined) return true;
      let within = false;
      try {
        within = await takeSpend(ns, SIGNED_IN_BUDGET, usd, limits.ceilingUsd, limits.ceilingWatch, now);
      } finally {
        if (!within) await giveBack(ns, limits.name, usd, now);
      }
      return within;
    },
  };
}
