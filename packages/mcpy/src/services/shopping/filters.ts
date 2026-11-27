/**
 * What mcpy applies on the rows when a site does not: price bounds, sort and
 * the listing filters. A filter the site applied (SiteRequest.applies) is
 * trusted. A filter on a field no row states is reported as ignored instead
 * of emptying the page; rows that lack a field the others state are dropped
 * (they cannot be shown to match). Category and attributes exist only on the
 * site's side: a site that did not apply them reports them ignored.
 */

import { RequestPart, type RequestPart as Part } from "../common.js";
import { FASHION_GRADE_ORDER } from "./fashion-schema.js";
import { CARD_CONDITION_ORDER, ShoppingSort, type Listing, type ShoppingSearchQuery } from "./schema.js";
import type { SiteRequest } from "../../sites/types.js";

export interface Filtered {
  rows: Listing[];
  ignored: Part[];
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
  let out = rows;
  const applies = req.applies ?? {};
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
  out = fashionFilters(out, input, ignored);
  if (input.category && !applies.category) ignored.push(RequestPart.Category);
  if (input.attributes && !applies.attributes) ignored.push(RequestPart.Attributes);
  if (!applies.sort && input.sort !== ShoppingSort.Relevance) {
    const sorted = sortRows(out, input.sort);
    if (sorted) out = sorted;
    // Sorting one page locally is not the site's order across all its results.
    ignored.push(RequestPart.Sort);
  }
  return { rows: out, ignored };
}

/** "8.5", "US 8.5" and "8.5 M" all state size 8.5; "M" is not "XS M". */
const sizeText = (v: string): string => v.toLowerCase().replace(/[^a-z0-9.½]+/g, " ").trim();
function sizeMatches(sizes: readonly string[], wanted: readonly string[]): boolean {
  const targets = wanted.map(sizeText);
  return sizes.some((s) => {
    const words = sizeText(s).split(" ");
    return targets.some((t) => sizeText(s) === t || (!t.includes(" ") && words.includes(t) && words.length <= 2));
  });
}

/** shopping_fashion's grade (this or better), size, size system and colors. */
function fashionFilters(rows: Listing[], input: ShoppingSearchQuery, ignored: Part[]): Listing[] {
  let out = rows;
  if (input.grade) {
    const worst = FASHION_GRADE_ORDER.indexOf(input.grade);
    out = byField(out, (l) => l.grade !== undefined, (l) => FASHION_GRADE_ORDER.indexOf(l.grade!) <= worst, RequestPart.Grade, ignored);
  }
  if (input.size) out = byField(out, (l) => !!l.sizes?.length, (l) => sizeMatches(l.sizes!, input.size!), RequestPart.Size, ignored);
  if (input.size_system) out = byField(out, (l) => l.size_system !== undefined, (l) => l.size_system === input.size_system, RequestPart.SizeSystem, ignored);
  if (input.color) {
    const wanted = new Set<string>(input.color);
    out = byField(out, (l) => !!l.colors?.length, (l) => l.colors!.some((c) => wanted.has(c)), RequestPart.Color, ignored);
  }
  return out;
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
