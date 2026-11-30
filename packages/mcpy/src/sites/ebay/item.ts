/**
 * An eBay listing page, for shopping_item. Its JSON-LD calls open-box goods
 * new and says neither the format nor the bids, and an auction's price there
 * can be behind the bid shown (live 2026-11-30). So the price section decides
 * format, price and bids, and the condition the page states wins.
 */

import { Condition, ListingFormat } from "../../services/shopping/schema.js";
import { attr, first, text } from "../readers/html.js";
import { readItemPage } from "../readers/item.js";
import { amount, count } from "../readers/values.js";
import type { RawListing, ReadOutcome, ShoppingSite, SitePage } from "../types.js";

const PRICE = /data-testid="x-price-primary"[^>]*>([\s\S]*?)<\/div>/;
const BIDS = /data-testid="x-bid-count"[^>]*>([\s\S]*?)<\/div>/;
const CONDITION_TEXT = /class="x-item-condition-text"[\s\S]*?<span class="ux-textspans[^"]*">([^<]+)</;
const CONDITION_BUTTON = /<button\b[^>]*aria-label="[^"]* - About this item condition"[^>]*>/g;

/** eBay's English condition labels, most specific first; a label starting otherwise is not guessed. */
const CONDITIONS: readonly (readonly [RegExp, Condition])[] = [
  [/^(?:open box|new[ (]*other|new with(?:out)? (?:box|tags)|new with defects)/i, Condition.OpenBox],
  [/refurbished/i, Condition.Refurbished],
  [/^for parts/i, Condition.ForParts],
  [/^(?:used|pre-owned|like new|very good|good|acceptable|graded|ungraded)\b/i, Condition.Used],
  [/^(?:brand )?new$/i, Condition.New],
];

const conditionOf = (label: string | undefined): Condition | undefined => (label ? CONDITIONS.find(([re]) => re.test(label.trim()))?.[1] : undefined);

/** Every condition label the page shows, in order; "More information" is the same button without one. */
function conditionLabels(html: string): string[] {
  const buttons = [...html.matchAll(CONDITION_BUTTON)].map((m) => attr(m[0], "aria-label")?.replace(/ - About this item condition$/, ""));
  return [text(first(html, CONDITION_TEXT)), ...buttons].filter((l): l is string => !!l && l !== "More information");
}

/** What the price section states: an auction's bid, its Buy It Now price apart, or the asking price. */
function priceSection(html: string): Partial<RawListing> {
  const start = html.indexOf('data-testid="x-price-section"');
  if (start < 0) return {};
  const section = html.slice(start, start + 20_000);
  const bid = section.indexOf('data-testid="x-bid-price"');
  const bin = section.indexOf('data-testid="x-bin-price"');
  const priceFrom = (at: number): number | undefined => amount(text(first(section.slice(at), PRICE)));
  if (bid >= 0) {
    return {
      format: ListingFormat.Auction,
      price: priceFrom(bid),
      bids: count(text(first(section.slice(bid), BIDS))?.split(" ")[0]),
      buyNow: bin > bid ? priceFrom(bin) : undefined,
    };
  }
  if (bin < 0) return {};
  return { format: section.slice(bin).includes("x-price-primary__orBestOffer") ? ListingFormat.BestOffer : ListingFormat.FixedPrice, price: priceFrom(bin) };
}

export function readEbayItem(page: SitePage): ReadOutcome {
  const base = readItemPage(page);
  if (base.kind !== "results" || !base.rows[0]) return base;
  const row = base.rows[0];
  const stated = priceSection(page.content);
  const labels = conditionLabels(page.content);
  const condition = labels.length ? labels.map(conditionOf).find(Boolean) : row.condition;
  return { ...base, rows: [{ ...row, ...stated, price: stated.price ?? row.price, condition }] };
}

export const ebayItem: NonNullable<ShoppingSite["item"]> = { request: (url) => ({ url }), read: readEbayItem };
