/** How the engine judges a non-page answer, and what it costs; shared by the operations. */

import { AttemptOutcome } from "../enums.js";
import type { SearchProvider, SearchRequest } from "../providers/types.js";
import type { Judgement } from "./chain.js";

/**
 * Paper and listing judgement: results are final; no results move on to the
 * next source. If every source is empty, the empty answer is still returned.
 */
export function emptyMovesOn(hits: unknown[]): Judgement {
  return hits.length ? { outcome: AttemptOutcome.Ok } : { outcome: AttemptOutcome.Escalate, reason: "no results", salvageable: true };
}

/**
 * Web search judgement: any answer is final, empty included; only a failing
 * source (out of credit, down, timed out) moves on. Paying the next source
 * after an empty answer rescued 13 of 87 searches in three days (2026-12-07
 * to 12-10) at 2.5-6x the first source's price and ~38 s a news search.
 */
export function answerIsFinal(): Judgement {
  return { outcome: AttemptOutcome.Ok };
}

/** What one attempt at this search costs on a provider. */
export const searchCost = (req: SearchRequest) => (p: SearchProvider) => p.costOf?.(req) ?? p.costPerCall;

/** Empty search results may be a transient upstream hiccup: keep them briefly. */
export const EMPTY_SEARCH_TTL_SECONDS = 60;
