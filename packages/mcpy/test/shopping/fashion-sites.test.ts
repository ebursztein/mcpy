/**
 * The fashion stores ported from Shopishka, on responses recorded through
 * mcpy's fetcher on 2026-11-26 (RealReal GraphQL and Poshmark state trimmed
 * to a few rows; Gilt's are Shopishka's recorded fixtures).
 */

import { describe, expect, it } from "vitest";
import { gilt } from "../../src/sites/fashion/gilt.js";
import { conditionOf, defectsIn, gradeOf, measurementsIn, sellerClaim } from "../../src/sites/fashion/grades.js";
import { poshmark, poshmarkSlug } from "../../src/sites/fashion/poshmark.js";
import { therealreal } from "../../src/sites/fashion/therealreal.js";
import { expectBlockedReadsFailed, fixture, listings, page, query } from "./site-harness.js";

const fx = (name: string) => fixture(`fashion/${name}`);

describe("therealreal", () => {
  it("searches the storefront GraphQL by query and cursor", () => {
    const req = therealreal.search(query({ query: "chanel flap", cursor: "YXJy" }));
    expect(req).toMatchObject({ url: "https://api.therealreal.com/graphql", method: "POST", headers: { "x-trr-version": "1" } });
    expect(JSON.parse(req.body!)).toMatchObject({ operationName: "McpySearch", variables: { query: "chanel flap", first: 48, after: "YXJy" } });
    // Sort and price are not sent: mcpy applies them on the rows.
    expect(req.applies).toBeUndefined();
  });

  it("reads store grades, brand, price, status and the next cursor", () => {
    const { outcome, listings: ls } = listings(therealreal, fx("therealreal-search.json"));
    expect(outcome).toMatchObject({ kind: "results", hasMore: true, nextCursor: "YXJyYXljb25uZWN0aW9uOjI=" });
    expect(ls.map((l) => [l.id, l.grade])).toEqual([
      ["chanel-quilted-cc-flap-bag-wi98s", "poor"],
      ["chanel-classic-small-double-flap-xdfk9", "fair"],
      ["chanel-jersey-tweed-cc-flap-bag-wzv1d", "poor"],
    ]);
    expect(therealreal.itemUrl!(ls[1]!.id)).toBe("https://www.therealreal.com/products/chanel-classic-small-double-flap-xdfk9");
    expect(ls[1]).toMatchObject({
      url: "https://www.therealreal.com/products/women/handbags/shoulder-bags/chanel-classic-small-double-flap-xdfk9",
      title: "Classic Small Double Flap",
      price: { amount: 3175, currency: "USD" },
      brand: "Chanel",
      grade_basis: "store_grade",
      condition: "used",
      status: "available",
      details: { Gender: "Women", Condition: "Fair" },
    });
    expect(ls[0]!.details).toMatchObject({ "Original price": "$1,245.00" });
  });

  it("reads shoe sizes as US sizes and keeps the foreign size as a detail", () => {
    const [first] = listings(therealreal, fx("therealreal-shoes.json")).listings;
    expect(first).toMatchObject({ brand: "Gucci", sizes: ["8.5"], size_system: "us", details: { "Foreign Size": "IT 38.5", Condition: "As Is" } });
  });

  it("reads the item: grade, inspector's notes as disclosed defects, return policy and every photo", () => {
    const outcome = therealreal.item!.read(page(fx("therealreal-item.json"), "https://api.therealreal.com/graphql"));
    expect(outcome.kind).toBe("results");
    const row = outcome.kind === "results" ? outcome.rows[0]! : undefined;
    expect(row).toMatchObject({ grade: "fair", colors: ["Blue"], images: expect.arrayContaining([expect.stringMatching(/CHA1532850_3/)]) });
    expect(row!.description).toMatch(/^Chanel Shoulder Bag\. From the 1989-1991 Collection/);
    expect(row!.item).toEqual({
      measurements: undefined,
      conditionNotes: ["Heavy scuffs throughout; moderate residue at interior; moderate discoloration throughout; minor scratches and patina at hardware."],
      defects: ["Heavy scuffs throughout", "moderate residue at interior", "moderate discoloration throughout", "minor scratches and patina at hardware."],
      returnPolicy: { returnable: false, description: "This item is final sale and is not returnable." },
    });
    const req = therealreal.item!.request("https://www.therealreal.com/products/women/handbags/shoulder-bags/chanel-classic-small-double-flap-xdfk9");
    expect(JSON.parse(req.body!).variables).toEqual({ slug: "chanel-classic-small-double-flap-xdfk9" });
  });

  it("reads no edges as empty, GraphQL errors and other JSON as failed", () => {
    expect(listings(therealreal, JSON.stringify({ data: { productsSearch: { edges: [], pageInfo: { hasNextPage: false } } } })).outcome.kind).toBe("empty");
    expect(listings(therealreal, JSON.stringify({ errors: [{ message: "Cannot query field" }] })).outcome).toMatchObject({ kind: "failed", failure: "redesigned" });
    expect(listings(therealreal, "<html>nope</html>").outcome).toMatchObject({ kind: "failed", failure: "redesigned" });
  });
});

describe("poshmark", () => {
  it("pages by max_id (page=2 is ignored by Poshmark) and applies the sort", () => {
    expect(poshmark.search(query({ query: "chanel flap", page: 3 })).url).toBe("https://poshmark.com/search?query=chanel%20flap&type=listings&sort_by=added_desc&max_id=3");
    expect(poshmark.search(query({ sort: "price_low" })).url).toBe("https://poshmark.com/search?query=charizard&type=listings&sort_by=price_asc");
    const relevance = poshmark.search(query({ sort: "relevance" }));
    expect(relevance.url).toBe("https://poshmark.com/search?query=charizard&type=listings");
    expect(poshmark.search(query({ sort: "ending_soon" })).applies).toEqual({ sort: false });
  });

  it("reads the rendered state: the seller's grade code, sizes, colors, seller and posting time", () => {
    const { outcome, listings: ls } = listings(poshmark, fx("poshmark-search.html"));
    expect(outcome).toMatchObject({ kind: "results", hasMore: true });
    expect(ls.map((l) => l.grade)).toEqual(["good", "good", "good", "excellent"]);
    expect(ls[3]).toMatchObject({
      id: "6b0744caab650b8278d28d7b",
      url: "https://poshmark.com/listing/Chanel-Boy-Flap-Bag-Quilted-Medium-Green-6b0744caab650b8278d28d7b",
      price: { amount: 2533, currency: "USD" },
      grade_basis: "seller_claim",
      brand: "CHANEL",
      sizes: ["One Size"],
      size_system: "us",
      colors: ["green"],
      seller: { name: "ethanma181" },
      posted_at: "2026-11-25T12:30:32-08:00",
      details: { Category: "Women > Bags > Shoulder Bags", "Seller's condition": "Excellent used condition", "Original price": "$7400" },
    });
    expect(ls[1]!.colors).toEqual(["black", "red"]);
  });

  it("reads the item page: every photo, the seller's claim, disclosed flaws", () => {
    const outcome = poshmark.item!.read(page(fx("poshmark-item.html"), "https://poshmark.com/listing/Vintage-Chanel-Quilted-Flap-Bag-Aged-Calfskin-Chain-6b074b948b21c8ee56c84f94"));
    const row = outcome.kind === "results" ? outcome.rows[0]! : undefined;
    expect(row).toMatchObject({ id: "6b074b948b21c8ee56c84f94", grade: "good", item: { conditionNotes: ["Condition: good"], defects: ["Chain leather frayed."] } });
    expect(row!.images).toHaveLength(4);
    expect(row!.images![0]).toMatch(/\/l_6b074be34985e8dc034149ba\.jpeg$/);
  });

  it("falls back to the JSON-LD Product when the state has no listing", () => {
    const ld = fx("poshmark-item.html").replace(/window\.__INITIAL_STATE__=/, "window.__OTHER__=");
    const outcome = poshmark.item!.read(page(ld, "https://poshmark.com/listing/x"));
    expect(outcome.kind === "results" && outcome.rows[0]).toMatchObject({ id: "6b074b948b21c8ee56c84f94", price: 1995, title: "Vintage Chanel Quilted Flap Bag Aged Calfskin Chain" });
  });

  it("reads an empty grid as empty, a page without the state as failed, a challenge as blocked", () => {
    expect(listings(poshmark, fx("poshmark-empty.html")).outcome.kind).toBe("empty");
    expect(listings(poshmark, "<html><body>x</body></html>").outcome).toMatchObject({ kind: "failed", failure: "redesigned" });
    expectBlockedReadsFailed(poshmark);
  });

  it("slugs titles as Poshmark does", () => {
    expect(poshmarkSlug("Chanel Classic Flap Shoulder Bag Black & Red Like New")).toBe("Chanel-Classic-Flap-Shoulder-Bag-Black-Red-Like-New");
  });
});

describe("gilt", () => {
  it("searches the catalog API 0-based and hides sold-out products", () => {
    expect(gilt.search(query({ query: "boots", page: 2 })).url).toBe("https://www.gilt.com/api/v3.5/catalog/products?q=boots&pageSize=48&page=1&hideSoldOut=true");
  });

  it("reads products: price, compare-at price, in-stock sizes, no grade unless stated", () => {
    const { outcome, listings: ls } = listings(gilt, fx("gilt-search.json"));
    expect(outcome).toMatchObject({ kind: "results", hasMore: true });
    expect(ls[0]).toMatchObject({
      id: "335169856",
      url: "https://www.gilt.com/p/bos-co-bos-co-astra-waterproof-leather-boot-1311884285/?productContextId=335169856",
      price: { amount: 129.99, currency: "USD" },
      brand: "BOS & CO",
      sizes: ["40", "39", "38", "36"],
      status: "available",
      details: { "Compare at": "$280" },
    });
    expect(ls[0]!.grade).toBeUndefined();
    expect(ls[0]!.image).toMatch(/^https:\/\/asset[12]\.ruecdn\.com\//);
  });

  it("reads the item: gallery, measurements, final sale", () => {
    const outcome = gilt.item!.read(page(fx("gilt-item.json"), "https://www.gilt.com/api/v4/products/335169856"));
    const row = outcome.kind === "results" ? outcome.rows[0]! : undefined;
    expect(row!.images).toHaveLength(4);
    expect(row!.item!.measurements).toMatchObject({ Heel: "1.5in", Shaft: "6in" });
    expect(row!.item!.returnPolicy).toEqual({ returnable: false, description: "Please note: This is a Final Sale item. There are no returns." });
    expect(gilt.item!.request("https://www.gilt.com/p/x/?productContextId=335169856").url).toBe("https://www.gilt.com/api/v4/products/335169856");
  });

  it("reads today's live search and item answers (fetched without headers through the fallback chain)", () => {
    const { outcome, listings: ls } = listings(gilt, fx("gilt-live-search.json"));
    expect(outcome).toMatchObject({ kind: "results", hasMore: true });
    expect(ls[0]).toMatchObject({ id: "347350246", brand: "Gucci", price: { amount: 810, currency: "USD" }, sizes: ["7.5", "8"], details: { "Compare at": "$1090" } });
    const item = gilt.item!.read(page(fx("gilt-live-item.json"), "https://www.gilt.com/api/v4/products/347350246"));
    const row = item.kind === "results" ? item.rows[0]! : undefined;
    expect(row).toMatchObject({ details: { Category: "Men > Shoes > Loafers & Slip Ons", "Final sale": false }, sizes: ["7.5", "8"] });
    expect(row!.images).toHaveLength(4);
    // Not final sale, with a holiday window: returnable is not inferred.
    expect(row!.item!.returnPolicy).toEqual({ returnable: undefined, description: "**Extended Holiday Returns** Purchase this item through December 24 and you can return it through January 15." });
    expect(gilt.itemUrl!("347350246")).toBe("https://www.gilt.com/p/item/?productContextId=347350246");
  });

  it("reads DataDome's answer as blocked and other JSON as failed", () => {
    expect(listings(gilt, JSON.stringify({ url: "https://geo.captcha-delivery.com/captcha/?initialCid=x" })).outcome).toMatchObject({ kind: "failed", failure: "blocked" });
    expect(listings(gilt, JSON.stringify({ data: "nope" })).outcome).toMatchObject({ kind: "failed", failure: "redesigned" });
    expect(listings(gilt, JSON.stringify({ data: [], meta: { currentPage: 0, totalPages: 0 } })).outcome.kind).toBe("empty");
  });
});

describe("fashion grades", () => {
  it("maps store and seller words onto the grade scale", () => {
    expect(["NWT", "New with tags", "Pristine", "Like new", "Excellent", "Very Good", "Good", "Fair", "As Is", "Shoulder Bag"].map(gradeOf)).toEqual([
      "new",
      "new",
      "pristine",
      "excellent",
      "excellent",
      "very_good",
      "good",
      "fair",
      "poor",
      undefined,
    ]);
    expect(conditionOf("new")).toBe("new");
    expect(conditionOf("fair")).toBe("used");
  });

  it("finds a seller's claim about the condition, not any use of a grade word", () => {
    expect(sellerClaim("Good used condition with visible scuffing")).toBe("Good used condition");
    expect(sellerClaim("Condition: excellent. No flaws")).toBe("Condition: excellent");
    expect(sellerClaim("A good bag for every day")).toBeUndefined();
  });

  it("finds disclosed flaws, not their absence, and measurements as written", () => {
    expect(defectsIn("Excellent used condition, no visible flaws. Light scratches on hardware.")).toEqual(["Light scratches on hardware."]);
    expect(defectsIn("Never worn.")).toBeUndefined();
    expect(measurementsIn("Heel height: 3.5 in. The dimensions are:\n7.75 x 4.5 x 1”")).toEqual({ Heel: "3.5 in", Dimensions: "7.75 x 4.5 x 1”" });
  });
});
