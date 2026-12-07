/**
 * Every kind of entry mcpy caches, with its version. This table is the whole
 * inventory: a key is `v<version>:<name>:<id>` (`v2:page:markdown:default:<hash>`),
 * so a key read off a log says what it holds and which code wrote it.
 *
 * Bump a space's version when what it stores changes shape or meaning: entries
 * written under the old version are then never read again, and expire.
 */
import { z } from "zod";
import { enumOf } from "../enums.js";

const cacheName = enumOf({
  /** A fetched page, as fetched (scripts run on it afterwards). */
  Page: "page",
  /** One exact copy of a page read in parts, under its version. */
  Pin: "pin",
  Search: "search",
  Papers: "papers",
  /** A marketplace's results from listing APIs. */
  Listings: "listings",
  /** A crypto_market answer. */
  CryptoMarket: "crypto:market",
  /** A crypto_coin answer. */
  CryptoCoin: "crypto:coin",
  /** A listing photo shopping_item attached. */
  Photo: "photo",
  /** A whole-table crypto source's table, shared by every call. */
  CryptoTable: "crypto:table",
  /** One symbol's stock_quote. */
  StockQuote: "stock:quote",
  /** A stock_history answer's daily bars. */
  StockHistory: "stock:history",
  /** What a company filed, as stock_fundamentals reads it. */
  StockFundamentals: "stock:fundamentals",
  /** A stock source's symbol-to-id list, shared by every call. */
  StockDirectory: "stock:directory",
  /** What French real estate sources answered, part by part; each part's own schema is in services/realestate/fr/parts.ts. */
  FrPlace: "realestate:fr:place",
  FrParcel: "realestate:fr:parcel",
  FrSections: "realestate:fr:sections",
  FrBuilding: "realestate:fr:building",
  FrCondominium: "realestate:fr:condominium",
  FrDiagnoses: "realestate:fr:diagnoses",
  FrSales: "realestate:fr:sales",
  FrPrices: "realestate:fr:prices",
  FrRisks: "realestate:fr:risks",
  FrPlanning: "realestate:fr:planning",
  FrRentIndicator: "realestate:fr:rent-indicator",
  FrCapTown: "realestate:fr:cap-town",
  FrCapZones: "realestate:fr:cap-zones",
  FrCapRows: "realestate:fr:cap-rows",
  FrAds: "realestate:fr:ads",
  FrAd: "realestate:fr:ad",
  /** A decision model's answers to questions about a state. */
  Decision: "decision",
  /** The page provider that last served a site. */
  SiteRoute: "route",
  /** A site whose paid page sources all just failed. */
  PaidFailure: "paid-failed",
} as const);
export const CacheName = cacheName.values;
export const CacheNameSchema = cacheName.schema;
export type CacheName = z.infer<typeof CacheNameSchema>;

/** The version of each space. Page, search, papers, listings and crypto kept the versions their keys always had. */
export const CACHE_VERSIONS: Readonly<Record<CacheName, number>> = {
  [CacheName.Page]: 2,
  [CacheName.Pin]: 1,
  [CacheName.Search]: 2,
  [CacheName.Papers]: 2,
  [CacheName.Listings]: 2,
  [CacheName.CryptoMarket]: 3,
  [CacheName.CryptoCoin]: 3,
  [CacheName.CryptoTable]: 1,
  [CacheName.Photo]: 1,
  [CacheName.StockQuote]: 1,
  [CacheName.StockHistory]: 1,
  [CacheName.StockFundamentals]: 1,
  [CacheName.StockDirectory]: 1,
  [CacheName.FrPlace]: 1,
  [CacheName.FrParcel]: 1,
  [CacheName.FrSections]: 1,
  [CacheName.FrBuilding]: 1,
  [CacheName.FrCondominium]: 1,
  [CacheName.FrDiagnoses]: 1,
  [CacheName.FrSales]: 1,
  [CacheName.FrPrices]: 1,
  [CacheName.FrRisks]: 1,
  [CacheName.FrPlanning]: 1,
  [CacheName.FrRentIndicator]: 1,
  [CacheName.FrCapTown]: 1,
  [CacheName.FrCapZones]: 1,
  [CacheName.FrCapRows]: 1,
  [CacheName.FrAds]: 1,
  [CacheName.FrAd]: 1,
  [CacheName.Decision]: 1,
  [CacheName.SiteRoute]: 1,
  [CacheName.PaidFailure]: 1,
};

/**
 * A space's handle: its name, its version and the schema every value read
 * back must pass (one that fails is reported `invalid` and missed). The
 * schema is required: nothing comes out of the cache unchecked.
 */
export interface CacheSpace<T> {
  readonly name: CacheName;
  readonly version: number;
  readonly schema: z.ZodType<T>;
}

export function cacheSpace<T>(name: CacheName, schema: z.ZodType<T>): CacheSpace<T> {
  return { name, version: CACHE_VERSIONS[name], schema };
}

/** The key of entry `id` in `space`. */
export function cacheKey(space: CacheSpace<unknown>, id: string): string {
  return `v${space.version}:${space.name}:${id}`;
}

/**
 * A schema that checks the fields a value cannot do without and keeps every
 * other field as stored. For values typed by interfaces rather than schemas
 * (search hits, papers, listings, crypto sources): an entry missing one of
 * these fields is invalid, and an optional field added later is never dropped.
 */
export function requiredFields<T>(shape: z.ZodRawShape): z.ZodType<T> {
  return z.looseObject(shape) as unknown as z.ZodType<T>;
}
