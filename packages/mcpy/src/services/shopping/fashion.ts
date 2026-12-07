/**
 * shopping_fashion: shopping_search for clothes, shoes and bags. Same
 * service, same result; the input adds the fashion parts (resale grade,
 * size, size system, color) and drops what describes general goods
 * (condition, format, seller and site categories). It searches the
 * resale stores by default and keeps very good or better unless told
 * otherwise. Search rows attach no photos: shopping_item does.
 */

import { z } from "zod";
import { strictInput } from "../../api/input.js";
import { enumSet } from "../common.js";
import { fashionShape, FashionGrade, FashionGradeSchema } from "./fashion-schema.js";
import { Marketplace, MarketplaceSchema } from "./marketplace.js";
import { PRICE_ORDER, priceOrder, searchShape, TitleMatch, type ShoppingSearchQuery } from "./schema.js";

export const DEFAULT_FASHION_MARKETPLACES = [Marketplace.therealreal, Marketplace.poshmark, Marketplace.gilt, Marketplace.vinted_fr, Marketplace.ebay] as const;

const { query, sort, min_price, max_price, wanted, min_match, max_results, cursor, max_age } = searchShape;

const USE_GRADE = "unsupported here, use grade (a resale grade)";
const USE_CARDS = "unsupported here, use shopping_cards";
const USE_SEARCH = "unsupported here, use shopping_search";

export const ShoppingFashionInputSchema = strictInput(
  {
    marketplaces: enumSet(MarketplaceSchema, 10)
      .default([...DEFAULT_FASHION_MARKETPLACES])
      .describe("Sites to search (default: The RealReal, Poshmark, Gilt, Vinted, eBay); any shopping site works, those without grades or sizes report them ignored"),
    query: query.describe("Brand and item as a seller would write them, e.g. Chanel classic flap, Gucci horsebit loafers"),
    sort,
    min_price,
    max_price,
    ...fashionShape,
    grade: FashionGradeSchema.default(FashionGrade.VeryGood).describe("This grade or better (default very_good: new, pristine, excellent, very good)"),
    wanted,
    min_match,
    max_results,
    cursor,
    max_age,
  },
  {
    condition: USE_GRADE,
    game: USE_CARDS,
    card_condition: USE_CARDS,
    language: USE_CARDS,
    format: USE_SEARCH,
    seller: USE_SEARCH,
    seller_country: USE_SEARCH,
    category: USE_SEARCH,
    attributes: USE_SEARCH,
    facets: USE_SEARCH,
  },
).refine(priceOrder, PRICE_ORDER);

export type ShoppingFashionInput = z.input<typeof ShoppingFashionInputSchema>;

/** The service query a parsed shopping_fashion input runs. */
export function fashionQuery(input: z.infer<typeof ShoppingFashionInputSchema>): ShoppingSearchQuery {
  return { ...input, title_match: TitleMatch.Auto, facets: false };
}
