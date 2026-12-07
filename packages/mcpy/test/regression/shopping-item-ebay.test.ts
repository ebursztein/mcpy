/**
 * 2026-11-30 (chatgpt): shopping_item read eBay's JSON-LD only. It called an
 * open-box auction "new" and gave no format, so rising bids ($650, 660, 680)
 * looked like a price change. The page states both. Never delete these.
 */

import { describe, expect, it } from "vitest";
import { ContentKind, PageFormat } from "mcpy";
import { fakePages, page, testMcpy } from "../helpers.js";
import { fixture } from "../shopping/site-harness.js";

const item = (content: string, url = "https://www.ebay.com/itm/128226028337") =>
  testMcpy({ pages: [fakePages("direct", (req) => page({ url: req.url, finalUrl: req.url, content, contentType: "text/html", kind: ContentKind.Html, format: PageFormat.Html }))] }).mcpy.shoppingItem({ url });

describe("an eBay listing page", () => {
  it("is an auction at its current bid, in the condition the page states", async () => {
    const r = await item(fixture("ebay-americas/item-auction.html"));
    expect(r).toMatchObject({ format: "auction", price: { amount: 680, currency: "USD" }, auction: { bids: 4 }, condition: "open_box", status: "available" });
    expect(r.auction!.buy_now).toBeUndefined();
  });

  it("keeps an auction's bid and its Buy It Now price apart", async () => {
    const r = await item(fixture("ebay-americas/item-auction-buy-now.html"), "https://www.ebay.com/itm/800967386964");
    expect(r).toMatchObject({ format: "auction", price: { amount: 850, currency: "USD" }, auction: { bids: 0, buy_now: { amount: 1200, currency: "USD" } }, condition: "used" });
  });

  it("is a best offer at its asking price", async () => {
    const r = await item(fixture("ebay-americas/item-best-offer.html"), "https://www.ebay.com/itm/127050840095");
    expect(r).toMatchObject({ format: "best_offer", price: { amount: 500, currency: "USD" }, condition: "used" });
    expect(r.auction).toBeUndefined();
  });

  it("is a fixed price when it takes no offers", async () => {
    const r = await item(fixture("ebay-americas/item-best-offer.html").replace(/<span[^>]*x-price-primary__orBestOffer[\s\S]*?<\/span><\/span>/, ""), "https://www.ebay.com/itm/127050840095");
    expect(r.format).toBe("fixed_price");
  });

  it("states no condition rather than a wrong one when the page's words are unknown", async () => {
    const html = fixture("ebay-americas/item-auction.html").replace(/Open box/g, "Quelque chose");
    expect((await item(html)).condition).toBeUndefined();
  });

  it("falls back to the structured data when the page has no price section", async () => {
    const html = fixture("ebay-americas/item-auction.html").replace(/data-testid="x-/g, 'data-testid="y-').replace(/About this item condition/g, "");
    expect(await item(html)).toMatchObject({ price: { amount: 660, currency: "USD" }, condition: "new" });
    expect((await item(html)).format).toBeUndefined();
  });
});
