/**
 * 2026-11-30 (chatgpt): a search for fixed_price and best_offer returned
 * auctions. eBay's buyingOptions filter matches a listing offering any of the
 * options, so an auction with Buy It Now or offers passed, and mcpy trusted
 * the filter as applied. Never delete these.
 */

import { describe, expect, it } from "vitest";
import { ContentKind, ListingFormat, PageFormat } from "mcpy";
import { fakePages, page, testMcpy } from "../helpers.js";
import { fixture } from "../shopping/site-harness.js";

const content = fixture("ebay-americas/browse-formats.json");
const pages = () => ({
  ...fakePages("direct", (req) => page({ url: req.url, finalUrl: req.url, content, contentType: "application/json", kind: ContentKind.Json, format: PageFormat.Html })),
  capabilities: { headers: true },
});
const search = (extra: object = {}) => testMcpy({ pages: [pages()] }).mcpy.shopping({ marketplaces: ["ebay"], query: "PS5 Pro", sort: "price_low", ...extra });
const formats = (r: Awaited<ReturnType<typeof search>>) => r.results.map((l) => l.format).sort();

describe("a filter the site applied loosely", () => {
  it("the fixture holds auctions eBay returned for fixed_price and best_offer", async () => {
    expect(formats(await search())).toEqual(["auction", "auction", "auction", "best_offer", "best_offer", "fixed_price", "fixed_price"]);
  });

  it("never returns an auction to a caller that did not ask for one", async () => {
    const r = await search({ format: [ListingFormat.FixedPrice, ListingFormat.BestOffer] });
    expect(formats(r)).toEqual(["best_offer", "best_offer", "fixed_price", "fixed_price"]);
    // eBay's count includes what was dropped: it is not stated then.
    expect(r.marketplaces[0]!.total).toBeUndefined();
    expect(r.marketplaces[0]!.ignored).toBeUndefined();
  });

  it("keeps fixed prices that also take offers: they can be bought at the price", async () => {
    expect(formats(await search({ format: [ListingFormat.FixedPrice] }))).toEqual(["best_offer", "best_offer", "fixed_price", "fixed_price"]);
  });

  it("returns only auctions when only auctions are asked for", async () => {
    expect(formats(await search({ format: [ListingFormat.Auction] }))).toEqual(["auction", "auction", "auction"]);
  });

  it("drops a stated condition that was not asked for", async () => {
    const r = await search({ condition: ["new"] });
    expect(r.results.length).toBeGreaterThan(0);
    expect(new Set(r.results.map((l) => l.condition))).toEqual(new Set(["new"]));
  });

  it("states the site's count when nothing was dropped", async () => {
    expect((await search()).marketplaces[0]!.total).toBe(28);
  });
});
