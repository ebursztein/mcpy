/**
 * What mcpy applies on the rows when a site does not: price bounds, sort and
 * the listing filters. A filter the site applied (SiteRequest.applies) is
 * trusted, except for a format or condition a row states otherwise (eBay's
 * format filter passes auctions that also have a Buy It Now price). A filter on a field no row states is reported as ignored instead
 * of emptying the page; rows that lack a field the others state are dropped
 * (they cannot be shown to match). Category and attributes exist only on the
 * site's side: a site that did not apply them reports them ignored.
 */

import { RequestPart, type RequestPart as Part } from "../common.js";
import { CARD_CONDITION_ORDER, ListingFormat, ShoppingSort, type Listing, type ShoppingSearchQuery } from "./schema.js";
import type { SiteRequest } from "../../sites/types.js";

export interface Filtered {
  rows: Listing[];
  ignored: Part[];
  /** Rows dropped for stating what a filter the site claimed should have excluded. */
  contradicted: number;
}

const saleKind = (f: ListingFormat): "auction" | "wanted" | "sale" => (f === ListingFormat.Auction ? "auction" : f === ListingFormat.Wanted ? "wanted" : "sale");

/** Whether a row's stated format or condition contradicts a filter its site applied. An ask that takes offers can be bought at its price, so the two are one kind of sale. */
function contradicts(l: Listing, input: ShoppingSearchQuery, applies: NonNullable<SiteRequest["applies"]>): boolean {
  if (applies.format && input.format && l.format && !input.format.some((f) => saleKind(f) === saleKind(l.format!))) return true;
  return Boolean(applies.condition && input.condition && l.condition && !input.condition.includes(l.condition));
}

function byField(rows: Listing[], has: (l: Listing) => boolean, keep: (l: Listing) => boolean, part: Part, ignored: Part[]): Listing[] {
  if (!rows.some(has)) {
    if (rows.length) ignored.push(part);
    return rows;
  }
  return rows.filter((l) => has(l) && keep(l));
}

export function applyFilters(rows: Listing[], input: ShoppingSearchQuery, req: SiteRequest): Filtered {
  const ignored: Part[] = [];
  const applies = req.applies ?? {};
  let out = rows.filter((l) => !contradicts(l, input, applies));
  const contradicted = rows.length - out.length;
  if (input.min_price !== undefined && !applies.minPrice) {
    out = byField(out, (l) => l.price !== undefined, (l) => l.price!.amount >= input.min_price!, RequestPart.MinPrice, ignored);
  }
  if (input.max_price !== undefined && !applies.maxPrice) {
    out = byField(out, (l) => l.price !== undefined, (l) => l.price!.amount <= input.max_price!, RequestPart.MaxPrice, ignored);
  }
  if (input.condition && !applies.condition) {
    const wanted = new Set(input.condition);
    out = byField(out, (l) => l.condition !== undefined, (l) => wanted.has(l.condition!), RequestPart.Condition, ignored);
  }
  if (input.card_condition) {
    const worst = CARD_CONDITION_ORDER.indexOf(input.card_condition);
    out = byField(out, (l) => l.card_condition !== undefined, (l) => CARD_CONDITION_ORDER.indexOf(l.card_condition!) <= worst, RequestPart.CardCondition, ignored);
  }
  if (input.language && !applies.language) {
    const wanted = new Set<string>(input.language);
    out = byField(out, (l) => l.language !== undefined, (l) => wanted.has(l.language!), RequestPart.Language, ignored);
  }
  if (input.format && !applies.format) {
    const wanted = new Set<string>(input.format);
    out = byField(out, (l) => l.format !== undefined, (l) => wanted.has(l.format!), RequestPart.Format, ignored);
  }
  if (input.seller_country && !applies.sellerCountry) {
    const wanted = new Set<string>(input.seller_country);
    out = byField(out, (l) => l.country !== undefined, (l) => wanted.has(l.country!), RequestPart.SellerCountry, ignored);
  }
  if (input.seller && !applies.seller) {
    const wanted = input.seller.toLowerCase();
    out = byField(out, (l) => l.seller !== undefined, (l) => l.seller!.name.toLowerCase() === wanted, RequestPart.Seller, ignored);
  }
  if (input.category && !applies.category) ignored.push(RequestPart.Category);
  if (input.attributes && !applies.attributes) ignored.push(RequestPart.Attributes);
  if (!applies.sort && input.sort !== ShoppingSort.Relevance) {
    const sorted = sortRows(out, input.sort);
    if (sorted) out = sorted;
    // Sorting one page locally is not the site's order across all its results.
    ignored.push(RequestPart.Sort);
  }
  return { rows: out, ignored, contradicted };
}

/** Rows sorted by `sort` when every row states the field; otherwise undefined. */
function sortRows(rows: Listing[], sort: ShoppingSearchQuery["sort"]): Listing[] | undefined {
  const key = (l: Listing): number | undefined => {
    if (sort === ShoppingSort.PriceLow || sort === ShoppingSort.PriceHigh) return l.price?.amount;
    if (sort === ShoppingSort.Newest) return l.posted_at ? Date.parse(l.posted_at) : undefined;
    if (sort === ShoppingSort.EndingSoon) return l.auction?.ends_at ? Date.parse(l.auction.ends_at) : undefined;
    return undefined;
  };
  if (!rows.every((l) => key(l) !== undefined)) return undefined;
  const dir = sort === ShoppingSort.PriceHigh || sort === ShoppingSort.Newest ? -1 : 1;
  return [...rows].sort((a, b) => dir * (key(a)! - key(b)!));
}
