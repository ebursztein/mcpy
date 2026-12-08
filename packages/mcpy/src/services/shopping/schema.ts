/**
 * shopping_search and shopping_item. One result is one listing on one site;
 * nothing is merged across sites and nothing is inferred: a field the page
 * does not state is absent. A site answers in one of three distinguishable
 * ways: results (ok), a real empty result page (empty), or not a result page
 * (failed, with a reason).
 */

import { z } from "zod";
import { enumOf, ErrorCodeSchema } from "../../enums.js";
import { retired, strictInput } from "../../api/input.js";
import { maxAgeField, ResultMetaSchema } from "../../schemas.js";
import {
  CountrySchema,
  enumSet,
  LanguageSchema,
  MAX_CURSOR_CHARS,
  MoneySchema,
  RequestPartSchema,
  SiteFailureSchema,
  SiteStatusSchema,
  TextSchema,
  TimestampSchema,
  UrlSchema,
} from "../common.js";
import { ColorSchema, fashionShape, FashionGradeSchema, GradeBasisSchema, SizeSystemSchema } from "./fashion-schema.js";
import { MarketplaceSchema } from "./marketplace.js";

const condition = enumOf({ New: "new", OpenBox: "open_box", Refurbished: "refurbished", Used: "used", ForParts: "for_parts" } as const);
export const Condition = condition.values;
export const ConditionSchema = condition.schema;
export type Condition = z.infer<typeof ConditionSchema>;

/** Trading-card grade on Cardmarket's seven-step scale; each site's reader maps its own scale. */
const cardCondition = enumOf({
  Mint: "mint",
  NearMint: "near_mint",
  Excellent: "excellent",
  Good: "good",
  LightPlayed: "light_played",
  Played: "played",
  Poor: "poor",
} as const);
export const CardCondition = cardCondition.values;
export const CardConditionSchema = cardCondition.schema;
export type CardCondition = z.infer<typeof CardConditionSchema>;
/** Best first, so "this grade or better" is an index comparison. */
export const CARD_CONDITION_ORDER: readonly CardCondition[] = cardCondition.schema.options;

/** wanted: a buyer's post, never an ask. */
const listingFormat = enumOf({ FixedPrice: "fixed_price", Auction: "auction", BestOffer: "best_offer", Wanted: "wanted" } as const);
export const ListingFormat = listingFormat.values;
export const ListingFormatSchema = listingFormat.schema;
export type ListingFormat = z.infer<typeof ListingFormatSchema>;

const listingStatus = enumOf({ Available: "available", Reserved: "reserved", SoldOut: "sold_out" } as const);
export const ListingStatus = listingStatus.values;
export const ListingStatusSchema = listingStatus.schema;
export type ListingStatus = z.infer<typeof ListingStatusSchema>;

/** Trading-card game, for card marketplaces and shops that sell several (Cardmarket, CardTrader...). */
const game = enumOf({ Pokemon: "pokemon", Magic: "mtg", YuGiOh: "yugioh", OnePiece: "one_piece", Lorcana: "lorcana" } as const);
export const Game = game.values;
export const GameSchema = game.schema;
export type Game = z.infer<typeof GameSchema>;

const shoppingSort = enumOf({ Newest: "newest", Relevance: "relevance", PriceLow: "price_low", PriceHigh: "price_high", EndingSoon: "ending_soon" } as const);
export const ShoppingSort = shoppingSort.values;
export const ShoppingSortSchema = shoppingSort.schema;
export type ShoppingSort = z.infer<typeof ShoppingSortSchema>;

/**
 * How a row's title must state the query. auto: all_words on sites known to
 * match loosely (any word, or the description), any elsewhere.
 */
const titleMatch = enumOf({ Auto: "auto", Any: "any", AllWords: "all_words", Phrase: "phrase" } as const);
export const TitleMatch = titleMatch.values;
export const TitleMatchSchema = titleMatch.schema;
export type TitleMatch = z.infer<typeof TitleMatchSchema>;

/** Whether the rows carry match scores: all of them, some, or none (no model answered). */
const matchStatus = enumOf({ Scored: "scored", Partial: "partial", Unscored: "unscored" } as const);
export const MatchStatus = matchStatus.values;
export const MatchStatusSchema = matchStatus.schema;
export type MatchStatus = z.infer<typeof MatchStatusSchema>;

export const MAX_LISTINGS = 60;
export const MAX_SEARCH_DETAILS = 10;

/**
 * Every shopping search tool runs the same service on one query. Each tool's
 * public input is a slice of it: shopping_search the generic filters,
 * shopping_cards those plus the trading-card ones (cards.ts). A part no tool
 * exposes stays out of every public schema.
 */
export const searchShape = {
  marketplaces: enumSet(MarketplaceSchema, 10).describe("Sites to search; each key is one domain with its own currency, e.g. ebay_de, leboncoin, yahoo_auctions, cardmarket"),
  query: z.string().trim().min(1).max(300).describe("As a seller would write it, in the site's language (リザードン, Glurak)"),
  sort: ShoppingSortSchema.default(ShoppingSort.Newest).describe("A site that cannot sort this way reports sort in ignored"),
  min_price: z.number().nonnegative().optional().describe("In each site's own currency; applied by the site or by mcpy on the rows"),
  max_price: z.number().positive().optional(),
  condition: enumSet(ConditionSchema, 5).optional(),
  format: enumSet(ListingFormatSchema, 4).optional(),
  seller_country: enumSet(CountrySchema, 10).optional().describe("Only items located in these countries (applied by the site, or by mcpy on rows that state a country)"),
  seller: z.string().trim().min(1).max(100).optional().describe("Only this seller's listings, by the name the site shows"),
  category: z.string().trim().min(1).max(50).optional().describe("The site's own category id, as facets list it; sites without categories report it in ignored"),
  attributes: z
    .record(z.string().trim().min(1).max(100), z.array(z.string().trim().min(1).max(100)).min(1).max(10))
    .refine((a) => Object.keys(a).length >= 1 && Object.keys(a).length <= 10, { message: "1 to 10 attributes" })
    .optional()
    .describe('Item specifics as the site names them, as facets list them, any value matching, e.g. {"Grade": ["10", "9.5"]}. Sites without them report attributes in ignored'),
  facets: z.boolean().default(false).describe("Also report each site's categories and item specifics with counts, from the sites that state them (to pick category and attributes)"),
  title_match: TitleMatchSchema.default(TitleMatch.Auto).describe(
    "Rows whose title lacks the query are dropped: all_words (every word), phrase (the words together, in order), any (the site's own matching). auto: all_words on sites that match loosely, any elsewhere",
  ),
  wanted: z.string().trim().min(1).max(500).optional().describe("What counts as a match, in a phrase that completes 'Is this listing ...?', e.g. \"a complete PS5 Pro console, not an accessory, cover or another model\". Scores are better with it"),
  min_match: z.number().min(0).max(1).optional().describe("Drop listings whose match is below this, e.g. 0.3; unscored ones are kept"),
  max_results: z.number().int().min(1).max(MAX_LISTINGS).default(MAX_LISTINGS).describe("Listings in total for this call"),
  cursor: z.string().min(1).max(MAX_CURSOR_CHARS).optional().describe("next_cursor from the previous call, with the same other inputs. A site that failed or timed out on its first page is not in it: search again without a cursor to retry it"),
  max_age: maxAgeField(900),
};

/** The trading-card parts; only shopping_cards takes them. */
export const cardShape = {
  game: GameSchema.optional().describe("Which game to search on card sites (default: each site's main game); sites without it report unsupported"),
  card_condition: CardConditionSchema.optional().describe("This grade or better"),
  language: enumSet(LanguageSchema, 10).optional().describe("Only cards printed in these languages"),
};

/** Parameters shopping_search refuses with a pointer to the tool that takes them. */
const USE_CARDS = "unsupported here, use shopping_cards";
const USE_FASHION = "unsupported here, use shopping_fashion";
export const VERTICAL_HINTS: Readonly<Record<string, string>> = {
  game: USE_CARDS,
  card_condition: USE_CARDS,
  language: USE_CARDS,
  grade: USE_FASHION,
  size: USE_FASHION,
  size_system: USE_FASHION,
  color: USE_FASHION,
};

/** Tuning knobs the shopping tools no longer take: accepted and ignored (see `retired`). */
export const RETIRED_SHOPPING_PARAMETERS = ["max_products"] as const;

export function priceOrder<T extends { min_price?: number | undefined; max_price?: number | undefined }>(s: T): boolean {
  return s.min_price === undefined || s.max_price === undefined || s.min_price <= s.max_price;
}
export const PRICE_ORDER = { message: "min_price is above max_price", path: ["min_price"] };

export const ShoppingSearchInputSchema = retired(strictInput(searchShape, VERTICAL_HINTS).refine(priceOrder, PRICE_ORDER), RETIRED_SHOPPING_PARAMETERS);

/** What the shopping service runs; every search tool's parsed input is one. */
const ShoppingQuerySchema = z.object({ ...searchShape, ...cardShape, ...fashionShape });

export const SellerSchema = z.object({
  name: z.string().min(1).max(200),
  feedback_count: z.number().int().nonnegative().optional(),
  feedback_percent: z.number().min(0).max(100).optional(),
});

export const AuctionSchema = z.object({
  bids: z.number().int().nonnegative().optional(),
  ends_at: TimestampSchema.optional(),
  buy_now: MoneySchema.optional().describe("Buy-now price; price is the current bid, which is not an ask"),
});

export const ProductRefSchema = z.object({
  id: z.string().min(1).max(200),
  url: UrlSchema,
  title: z.string().min(1).max(500).optional(),
});

export const SearchDetailsSchema = z
  .record(z.string().min(1).max(50), z.string().max(200))
  .refine((d) => Object.keys(d).length <= MAX_SEARCH_DETAILS, `at most ${MAX_SEARCH_DETAILS} details`);

export const ListingSchema = z.object({
  marketplace: MarketplaceSchema,
  id: z.string().min(1).max(200).describe("The site's own listing id"),
  url: UrlSchema.describe("Listing URL on the site's own domain, no tracking; for an offer on a product page, that page"),
  title: z.string().min(1).max(500).describe("As the seller wrote it, not translated"),
  title_original: z.string().max(500).optional(),
  description: TextSchema.optional(),
  price: MoneySchema.optional().describe("As stated; absent when the page shows none"),
  format: ListingFormatSchema.optional(),
  auction: AuctionSchema.optional(),
  shipping: MoneySchema.optional().describe("amount 0 is free shipping"),
  condition: ConditionSchema.optional(),
  card_condition: CardConditionSchema.optional(),
  language: LanguageSchema.optional().describe("Trading cards: the card's printed language"),
  quantity: z.number().int().positive().optional(),
  product: ProductRefSchema.optional().describe("The product page this offer is listed under"),
  status: ListingStatusSchema.optional(),
  posted_at: TimestampSchema.optional(),
  posted_text: z.string().max(50).optional().describe("The site's relative age when no time is stated; never guessed"),
  location: z.string().max(200).optional(),
  country: CountrySchema.optional().describe("Where the item is"),
  seller: SellerSchema.optional(),
  promoted: z.boolean().optional(),
  price_converted: z
    .boolean()
    .optional()
    .describe("The store showed a listing from another country in its own currency or with its own taxes; the seller's own price may differ"),
  image: UrlSchema.optional(),
  match: z.number().min(0).max(1).optional().describe("How likely the listing is the product searched for, from what the seller states; not whether it is genuine"),
  brand: z.string().min(1).max(100).optional(),
  grade: FashionGradeSchema.optional().describe("Resale grade, as the store or the seller states it"),
  grade_basis: GradeBasisSchema.optional(),
  sizes: z.array(z.string().min(1).max(30)).max(30).optional().describe("Sizes as the store states them; for a shop, those in stock"),
  size_system: SizeSystemSchema.optional(),
  colors: z.array(ColorSchema).max(5).optional(),
  details: SearchDetailsSchema.optional(),
});
export type Listing = z.infer<typeof ListingSchema>;

const FacetCountSchema = z.object({ value: z.string(), count: z.number().int().nonnegative() });
export const FacetsSchema = z.object({
  categories: z.array(z.object({ id: z.string(), name: z.string(), count: z.number().int().nonnegative() })).describe("Categories matching the search; pass an id as category"),
  attributes: z.array(z.object({ name: z.string(), values: z.array(FacetCountSchema) })).describe("Item specifics and their most common values; pass them as attributes"),
});
export type Facets = z.infer<typeof FacetsSchema>;

export const MarketplaceReportSchema = z.object({
  marketplace: MarketplaceSchema,
  status: SiteStatusSchema,
  results: z.number().int().nonnegative(),
  total: z.number().int().nonnegative().optional(),
  unmatched: z.number().int().positive().optional().describe("Rows this page returned whose title did not match the query (title_match); dropped"),
  cost_usd: z.number().nonnegative().optional().describe("Estimated USD this store cost this call"),
  search_url: UrlSchema,
  observed_at: TimestampSchema,
  ignored: z.array(RequestPartSchema).optional().describe("Requested but not applied; results are still returned"),
  failure: SiteFailureSchema.optional(),
  error: ErrorCodeSchema.optional(),
  http_status: z.number().int().optional(),
  final_url: UrlSchema.optional(),
  facets: FacetsSchema.optional(),
});
export type MarketplaceReport = z.infer<typeof MarketplaceReportSchema>;

export const ShoppingSearchResultSchema = z.object({
  query: z.string(),
  results: z.array(ListingSchema),
  match_status: MatchStatusSchema.optional(),
  marketplaces: z.array(MarketplaceReportSchema),
  next_cursor: z.string().max(MAX_CURSOR_CHARS).optional(),
  meta: ResultMetaSchema,
});

export type ShoppingSearchInput = z.input<typeof ShoppingSearchInputSchema>;
export type ShoppingSearchQuery = z.infer<typeof ShoppingQuerySchema>;
export type ShoppingSearchResult = z.infer<typeof ShoppingSearchResultSchema>;
