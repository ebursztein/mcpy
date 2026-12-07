/** One value per fact: the first source that states it wins, and those that disagree are named. */

import type { Fact, FactSource } from "../../schemas-realestate.js";

export interface Claim<V> {
  source: FactSource;
  value: V | undefined;
}

/** `claims` in order of precedence; `agree` says when two values are the same one. */
export function settle<V>(claims: readonly Claim<V>[], agree: (a: V, b: V) => boolean = (a, b) => a === b): Fact<V> | undefined {
  const stated = claims.filter((c): c is { source: FactSource; value: V } => c.value !== undefined);
  const [winner, ...rest] = stated;
  if (!winner) return undefined;
  const conflicts = rest.filter((c) => !agree(c.value, winner.value));
  return { value: winner.value, source: winner.source, ...(conflicts.length ? { conflicts } : {}) };
}

/** Two numbers within `tolerance` of each other. */
export const within = (tolerance: number) => (a: number, b: number) => Math.abs(a - b) <= tolerance;
/** Two numbers within a share of the larger one. */
export const withinShare = (share: number) => (a: number, b: number) => Math.abs(a - b) <= share * Math.max(Math.abs(a), Math.abs(b));
