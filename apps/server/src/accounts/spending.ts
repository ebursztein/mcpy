/** What signed-in people may spend: each their own cap, and all of them one ceiling. */

import type { SpendLimit } from "mcpy";
import { dailySpendLimit, type BudgetNamespaceLike, type CapWatch } from "../budget.js";

/** The budget object all signed-in people share; "@" keeps it clear of every client name. */
export const SIGNED_IN_BUDGET = "@signed-in";

const NOTHING: SpendLimit = { allows: async () => false, record: async () => undefined };

/** Within every limit, and counted in each. */
export function allOf(limits: readonly SpendLimit[]): SpendLimit {
  return {
    allows: async () => (await Promise.all(limits.map((l) => l.allows()))).every(Boolean),
    record: async (usd) => void (await Promise.all(limits.map((l) => l.record(usd)))),
  };
}

export interface PersonLimits {
  name: string;
  capUsd: number;
  /** Undefined: not under the ceiling (an admin). */
  ceilingUsd?: number;
  ceilingWatch?: CapWatch;
}

/** Without a BUDGET binding nothing can be counted, so a signed-in person gets free sources only. */
export function personSpendLimit(ns: BudgetNamespaceLike | undefined, limits: PersonLimits): SpendLimit {
  if (!ns) return NOTHING;
  const own = dailySpendLimit(ns, limits.name, limits.capUsd);
  return limits.ceilingUsd === undefined ? own : allOf([own, dailySpendLimit(ns, SIGNED_IN_BUDGET, limits.ceilingUsd, undefined, limits.ceilingWatch)]);
}
