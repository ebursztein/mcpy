/**
 * shopping_similar: listings like one listing, named by its marketplace and
 * id as a search returned them (each site's itemUrl). It reads the listing
 * (shopping_item), picks its vertical (a fashion store or a graded fashion
 * row: the fashion stores, in the listing's grade or better; a card site:
 * that site and its game; anything else: the listing's own site), builds a
 * search from it per mode, runs the shared search and ranks the candidates
 * (similar-rank.ts). One call, no cursor: the best of one window.
 */

import { z } from "zod";
import { strictInput } from "../../api/input.js";
import type { CallScope, Engine } from "../../engine/engine.js";
import { ResultMetaSchema, maxAgeField } from "../../schemas.js";
import { searchDetails } from "../../sites/normalize.js";
import { SITES } from "../../sites/registry.js";
import { fashionSites } from "../../sites/fashion/index.js";
import { ErrorCode } from "../../enums.js";
import { McpyError } from "../../errors.js";
import { enumSet } from "../common.js";
import { DEFAULT_FASHION_MARKETPLACES } from "./fashion.js";
import { shoppingItemOp } from "./item.js";
import { MarketplaceSchema, type Marketplace } from "./marketplace.js";
import { ListingSchema, MarketplaceReportSchema, MAX_LISTINGS, ShoppingSort, TitleMatch, type ShoppingSearchQuery } from "./schema.js";
import { combined, shoppingSearchOp, type Op } from "./service.js";
import { compatibleShape, isCheaper, itemOf, similarity, similarQuery, SimilarMode, SimilarModeSchema } from "./similar-rank.js";

export const ShoppingSimilarInputSchema = strictInput({
  marketplace: MarketplaceSchema.describe("The listing's marketplace, as a search result states it"),
  id: z.string().trim().min(1).max(200).describe("The listing's id, as a search result states it"),
  mode: SimilarModeSchema.default(SimilarMode.Style).describe(
    "exact: the same model; style: the same look; cheaper: the same look for less (same currency); same_brand; same_category; same_shape: the same cut (toe, heel, bag type)",
  ),
  marketplaces: enumSet(MarketplaceSchema, 10).optional().describe("Sites to search (default: the fashion stores for a fashion item, else the listing's own site)"),
  max_results: z.number().int().min(1).max(MAX_LISTINGS).default(20),
  max_age: maxAgeField(900),
});
export type ShoppingSimilarInput = z.input<typeof ShoppingSimilarInputSchema>;

export const ShoppingSimilarResultSchema = z.object({
  source: ListingSchema.omit({ match: true }).describe("The listing the others are like"),
  mode: SimilarModeSchema,
  query: z.string().describe("The search the listing became"),
  results: z.array(ListingSchema.omit({ match: true })).describe("Best match first"),
  marketplaces: z.array(MarketplaceReportSchema),
  meta: ResultMetaSchema,
});
export type ShoppingSimilarResult = z.infer<typeof ShoppingSimilarResultSchema>;

const FASHION_KEYS = new Set<string>(fashionSites.map((s) => s.key));

export async function shoppingSimilarOp(engine: Engine, input: z.infer<typeof ShoppingSimilarInputSchema>, scope: CallScope): Op<ShoppingSimilarResult> {
  const startedAt = Date.now();
  const url = SITES[input.marketplace]?.itemUrl?.(input.id);
  if (!url) throw new McpyError(ErrorCode.InvalidInput, `${input.marketplace} listings cannot be looked up by id`, ["shopping_similar reads fashion stores, Vinted and eBay"]);
  const read = await shoppingItemOp(engine, { url, images: 0, max_age: input.max_age }, scope);
  const { photos: _p, photo_failures: _f, images: _i, observed_at: _o, meta: _m, measurements: _me, condition_notes: _c, defects: _d, return_policy: _r, description, ...listing } = read.result;
  // The item's details are looser than a listing's (more of them, longer): clip them as a search row's are.
  const source = ListingSchema.parse({ ...listing, details: searchDetails(listing.details), ...(description ? { description: description.slice(0, 1_200) } : {}) });
  const site = SITES[source.marketplace];
  const fashion = FASHION_KEYS.has(source.marketplace) || source.grade !== undefined;
  const marketplaces: Marketplace[] = input.marketplaces ?? (fashion ? [...DEFAULT_FASHION_MARKETPLACES] : [source.marketplace]);
  const item = itemOf({ ...source, description });
  const query = similarQuery(item, input.mode) || source.title.slice(0, 300);
  const search: ShoppingSearchQuery = {
    marketplaces,
    query,
    sort: input.mode === SimilarMode.Cheaper ? ShoppingSort.PriceLow : ShoppingSort.Relevance,
    // The query is built from the item, not typed by a person: rank instead of dropping rows that lack a word.
    title_match: TitleMatch.Any,
    facets: false,
    max_results: MAX_LISTINGS,
    max_age: input.max_age,
    // Alternatives at least as good as the listing itself.
    ...(source.grade ? { grade: source.grade } : {}),
    ...(site?.games ? { game: site.games[0] } : {}),
  };
  const found = await shoppingSearchOp(engine, search, scope, { score: false });
  const results = found.result.results
    .filter((l) => !(l.marketplace === source.marketplace && l.id === source.id))
    .map((l) => ({ l, item: itemOf(l) }))
    .filter(({ item: c }) => input.mode !== SimilarMode.Cheaper || isCheaper(c, item))
    .filter(({ item: c }) => input.mode !== SimilarMode.SameShape || compatibleShape(c, item))
    .map(({ l, item: c }) => ({ l, score: similarity(c, item, input.mode) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, input.max_results)
    .map(({ l }) => l);
  const served = combined([read.served, found.served]);
  const result = ShoppingSimilarResultSchema.parse({
    source,
    mode: input.mode,
    query,
    results,
    marketplaces: found.result.marketplaces,
    meta: { cache: served.cache, latency_ms: Date.now() - startedAt, attempts: served.attempts },
  });
  return { result, served: { ...served, parts: found.served.parts }, outputChars: JSON.stringify(result).length };
}
