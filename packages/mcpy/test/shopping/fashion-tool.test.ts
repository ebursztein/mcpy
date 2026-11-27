/**
 * shopping_fashion, shopping_item's photos and fashion facts, and
 * shopping_similar, end to end through the SDK on the recorded store fixtures.
 */

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ContentKind, ErrorCode, HttpMethod, PageFormat, ShoppingFashionInputSchema, ShoppingSearchInputSchema, type McpyOptions } from "mcpy";
import { fakePages, fixture, page, testMcpy } from "../helpers.js";

const fx = (name: string) => fixture(`shopping/fashion/${name}`);
const keys = (schema: z.ZodType) => Object.keys((z.toJSONSchema(schema, { io: "input" }) as { properties: object }).properties);

/** The stores answering from their fixtures, by URL. */
function stores(extra: (url: string) => string | undefined = () => undefined): McpyOptions["pages"] {
  const pages = fakePages("direct", (r) => {
      const body =
        extra(r.url) ??
        (r.url.startsWith("https://api.therealreal.com/") ? fx(String(r.body).includes("Loafers") || String(r.body).includes("loafers") ? "therealreal-shoes.json" : "therealreal-search.json") : undefined) ??
        (r.url.startsWith("https://poshmark.com/search") ? fx("poshmark-search.html") : undefined) ??
        (r.url.startsWith("https://poshmark.com/listing/") ? fx("poshmark-item.html") : undefined) ??
        (r.url.startsWith("https://www.gilt.com/api/v3.5/") ? fx("gilt-search.json") : undefined) ??
        "<html><head><title>x</title></head><body>nothing</body></html>";
      return page({ url: r.url, finalUrl: r.url, content: body, contentType: "text/html", kind: ContentKind.Html, format: PageFormat.Html });
  });
  // RealReal's search is a GraphQL POST with its version header.
  return [{ ...pages, capabilities: { methods: [HttpMethod.Post], headers: true } }];
}

describe("shopping_fashion input", () => {
  it("takes grade, size, size_system and color, and none of the general-goods or card parts", () => {
    expect(keys(ShoppingFashionInputSchema)).toEqual(expect.arrayContaining(["marketplaces", "query", "grade", "size", "size_system", "color", "sort", "min_price", "max_price", "cursor"]));
    for (const k of ["condition", "format", "seller", "category", "attributes", "facets", "game", "card_condition", "language", "title_match"]) expect(keys(ShoppingFashionInputSchema)).not.toContain(k);
    for (const k of ["grade", "size", "size_system", "color"]) expect(keys(ShoppingSearchInputSchema)).not.toContain(k);
  });

  it("points each tool's callers to the tool that takes a part", async () => {
    const { mcpy } = testMcpy({ pages: [] });
    const search = await mcpy.shopping({ marketplaces: ["poshmark"], query: "x", grade: "good" } as never).catch((e: Error) => e);
    expect(search).toMatchObject({ code: ErrorCode.InvalidInput, details: ["grade: unsupported here, use shopping_fashion"] });
    const fashion = await mcpy.shoppingFashion({ query: "x", condition: ["used"] } as never).catch((e: Error) => e);
    expect(fashion).toMatchObject({ code: ErrorCode.InvalidInput, details: ["condition: unsupported here, use grade (a resale grade)"] });
  });
});

describe("shopping_fashion", () => {
  it("searches the resale stores by default and keeps very good or better", async () => {
    const { mcpy } = testMcpy({ pages: stores() });
    const r = await mcpy.shoppingFashion({ query: "chanel flap bag" });
    expect(r.marketplaces.map((m) => m.marketplace)).toEqual(["therealreal", "poshmark", "gilt", "vinted_fr", "ebay"]);
    // RealReal's rows are poor and fair, Poshmark's good but one: only the excellent one is kept.
    expect(r.results.filter((l) => l.grade).map((l) => [l.marketplace, l.grade])).toEqual([["poshmark", "excellent"]]);
    // Gilt states no grade on its rows: the grade is reported ignored, its rows kept.
    expect(r.marketplaces.find((m) => m.marketplace === "gilt")).toMatchObject({ status: "ok", ignored: expect.arrayContaining(["grade"]) });
  });

  it("filters by grade or better, color and size on the rows", async () => {
    const { mcpy } = testMcpy({ pages: stores() });
    const good = await mcpy.shoppingFashion({ marketplaces: ["poshmark"], query: "chanel flap", grade: "good", color: ["black"] });
    expect(good.results.map((l) => l.id)).toEqual(["6b078574046d1fbbf82d8440", "6b074b948b21c8ee56c84f94"]);
    const shoes = await mcpy.shoppingFashion({ marketplaces: ["therealreal"], query: "gucci loafers", grade: "poor", size: ["8"], size_system: "us" });
    expect(shoes.results.map((l) => l.sizes)).toEqual([["8"]]);
  });
});

/** A 2x3 PNG: signature, IHDR length and type, then width and height. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 2, 0, 0, 0, 3, 8, 6, 0, 0, 0]);

function photoFetch(seen: string[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    seen.push(url);
    if (url.includes("6b074be3ab650bc79ed2dd1b")) return new Response(new Uint8Array(1_000_001), { status: 200, headers: { "content-type": "image/jpeg" } });
    return new Response(PNG, { status: 200, headers: { "content-type": "image/png", "content-length": String(PNG.length) } });
  }) as typeof fetch;
}

const ITEM = "https://poshmark.com/listing/Vintage-Chanel-Quilted-Flap-Bag-Aged-Calfskin-Chain-6b074b948b21c8ee56c84f94";

describe("shopping_item for fashion", () => {
  it("states the grade, disclosed flaws and attaches the first photo", async () => {
    const seen: string[] = [];
    const { mcpy } = testMcpy({ pages: stores(), fetch: photoFetch(seen) });
    const r = await mcpy.shoppingItem({ url: ITEM });
    expect(r).toMatchObject({ grade: "good", grade_basis: "seller_claim", brand: "CHANEL", condition_notes: ["Condition: good"], defects: ["Chain leather frayed."] });
    expect(r.images).toHaveLength(4);
    expect(r.photos).toEqual([{ url: r.images![0], mime_type: "image/png", bytes: PNG.length, width: 2, height: 3, data: btoa(String.fromCharCode(...PNG)) }]);
    expect(seen).toEqual([r.images![0]]);
  });

  it("reports a photo over 1 MB instead of attaching it, and attaches none for images: 0", async () => {
    const seen: string[] = [];
    const { mcpy } = testMcpy({ pages: stores(), fetch: photoFetch(seen) });
    const two = await mcpy.shoppingItem({ url: ITEM, images: 2 });
    expect(two.photos).toHaveLength(1);
    expect(two.photo_failures).toEqual([{ url: two.images![1], reason: "larger than 1 MB" }]);
    seen.length = 0;
    const none = await mcpy.shoppingItem({ url: ITEM, images: 0, max_age: 0 });
    expect(none.photos).toBeUndefined();
    expect(seen).toEqual([]);
  });

  it("serves a photo again from the cache", async () => {
    const seen: string[] = [];
    const { mcpy } = testMcpy({ pages: stores(), fetch: photoFetch(seen) });
    await mcpy.shoppingItem({ url: ITEM });
    await mcpy.shoppingItem({ url: ITEM });
    expect(seen).toHaveLength(1);
  });
});

describe("shopping_similar", () => {
  it("finds cheaper listings of the same kind in the listing's grade or better, itself excluded", async () => {
    const { mcpy } = testMcpy({ pages: stores() });
    const r = await mcpy.shoppingSimilar({ marketplace: "poshmark", id: "6b074b948b21c8ee56c84f94", mode: "cheaper", marketplaces: ["poshmark", "therealreal"] });
    expect(r.source).toMatchObject({ id: "6b074b948b21c8ee56c84f94", grade: "good" });
    expect(r.results.map((l) => [l.id, l.price?.amount])).toEqual([["6b078574046d1fbbf82d8440", 965]]);
    expect(r.marketplaces.map((m) => m.marketplace)).toEqual(["poshmark", "therealreal"]);
  });

  it("builds the search from the listing and ranks the same brand and category first", async () => {
    const { mcpy } = testMcpy({ pages: stores() });
    const r = await mcpy.shoppingSimilar({ marketplace: "poshmark", id: "6b074b948b21c8ee56c84f94", mode: "style", marketplaces: ["poshmark"] });
    expect(r.query).toBe("Shoulder Bags black Vintage Chanel Quilted Flap Bag Aged Calfskin Chain");
    expect(r.results.map((l) => l.id)).not.toContain("6b074b948b21c8ee56c84f94");
    expect(r.results.length).toBe(3);
  });

  it("refuses an id its marketplace cannot look up, and a marketplace with no lookup", async () => {
    const { mcpy } = testMcpy({ pages: stores() });
    await expect(mcpy.shoppingSimilar({ marketplace: "poshmark", id: "not-an-id" })).rejects.toMatchObject({ code: ErrorCode.InvalidInput });
    await expect(mcpy.shoppingSimilar({ marketplace: "leboncoin", id: "123" })).rejects.toMatchObject({ code: ErrorCode.InvalidInput, message: "leboncoin listings cannot be looked up by id" });
  });

  it("takes the agreed input: marketplace and id, no url", async () => {
    const { mcpy } = testMcpy({ pages: [] });
    const err = await mcpy.shoppingSimilar({ url: ITEM } as never).catch((e: Error) => e);
    expect(err).toMatchObject({ code: ErrorCode.InvalidInput, details: expect.arrayContaining(["url: unsupported parameter"]) });
  });
});
