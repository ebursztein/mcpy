/**
 * Web search's two modes over one provider chain: fast takes the first
 * provider that answers (deduplicated); thorough runs a chain per provider in
 * parallel and merges their lists by rank fusion.
 */

import { SearchMode } from "../enums.js";
import type { FoundPage, SearchProvider, SearchRequest } from "../providers/types.js";
import type { ChainResult } from "./chain.js";
import { fanOut } from "./fanout.js";
import { searchCost } from "./judgements.js";
import { dedupe, mergeRanked, type MergedPage } from "./merge.js";

export async function runSearchMode(
  mode: SearchMode,
  providers: SearchProvider[],
  req: SearchRequest,
  chain: (providers: SearchProvider[]) => Promise<ChainResult<FoundPage[]>>,
  thoroughGraceMs: number,
): Promise<ChainResult<MergedPage[]>> {
  if (mode === SearchMode.Thorough) {
    return fanOut(providers, (p) => chain([p]), (lists: FoundPage[][]) => mergeRanked(lists, req.limit), thoroughGraceMs, searchCost(req));
  }
  const result = await chain(providers);
  return { ...result, value: dedupe(result.value, req.limit) };
}
