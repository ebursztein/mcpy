/**
 * The fashion stores (ported from Shopishka) against the real sites, through
 * the public SDK. RealReal and Poshmark answer a direct fetch; Gilt needs a
 * source that gets past DataDome (skipped without Bright Data's keys). Free
 * apart from Gilt's unlocker calls.
 */

import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createMcpy, LayeredCache } from "mcpy";
import { brightData, direct } from "mcpy/providers";

const DEV_VARS = new URL("../../../../apps/server/.dev.vars", import.meta.url);
const vars: Record<string, string> = {
  ...(existsSync(DEV_VARS)
    ? Object.fromEntries(
        readFileSync(DEV_VARS, "utf8")
          .split("\n")
          .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
          .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
      )
    : {}),
  ...(process.env as Record<string, string>),
};

const mcpy = () => createMcpy({ cache: new LayeredCache(), pages: [direct()] });

describe("fashion stores (live)", () => {
  it.each(["therealreal", "poshmark"] as const)("%s: searches, pages, and reads an item with its photo", async (store) => {
    const sdk = mcpy();
    const first = await sdk.shoppingFashion({ marketplaces: [store], query: "chanel flap bag", grade: "poor", max_results: 5, max_age: 0 });
    expect(first.marketplaces[0]).toMatchObject({ marketplace: store, status: "ok" });
    expect(first.results.length).toBeGreaterThan(0);
    for (const l of first.results) expect(l.grade ?? l.brand).toBeTruthy();
    const next = await sdk.shoppingFashion({ marketplaces: [store], query: "chanel flap bag", grade: "poor", max_results: 5, cursor: first.next_cursor });
    expect(next.results.map((l) => l.id)).not.toEqual(first.results.map((l) => l.id));

    const item = await sdk.shoppingItem({ url: first.results[0]!.url, max_age: 0 });
    expect(item.images?.length).toBeGreaterThan(0);
    expect(item.photos?.[0]).toMatchObject({ mime_type: expect.stringMatching(/^image\//), bytes: expect.any(Number) });
  });

  it("finds similar listings across stores", async () => {
    const sdk = mcpy();
    const found = await sdk.shoppingFashion({ marketplaces: ["poshmark"], query: "gucci horsebit loafers", grade: "good", max_results: 3 });
    const similar = await sdk.shoppingSimilar({ marketplace: found.results[0]!.marketplace, id: found.results[0]!.id, mode: "style", marketplaces: ["poshmark", "therealreal"], max_results: 5 });
    expect(similar.query.length).toBeGreaterThan(3);
    expect(similar.results.length).toBeGreaterThan(0);
  });

  it("finds similar listings from a RealReal listing by its id", async () => {
    const sdk = mcpy();
    const found = await sdk.shoppingFashion({ marketplaces: ["therealreal"], query: "gucci horsebit loafers", grade: "poor", max_results: 3 });
    const similar = await sdk.shoppingSimilar({ marketplace: "therealreal", id: found.results[0]!.id, mode: "same_brand", marketplaces: ["therealreal", "poshmark"], max_results: 5 });
    expect(similar.source.id).toBe(found.results[0]!.id);
    expect(similar.results.length).toBeGreaterThan(0);
  });
});

describe.skipIf(!vars["BRIGHTDATA_API_KEY"] || !vars["BRIGHTDATA_UNLOCKER_ZONE"])("gilt (live)", () => {
  it("searches through the unlocker", async () => {
    const sdk = createMcpy({ cache: new LayeredCache(), pages: [direct(), brightData({ apiKey: vars["BRIGHTDATA_API_KEY"]!, zone: vars["BRIGHTDATA_UNLOCKER_ZONE"]! })] });
    const r = await sdk.shoppingFashion({ marketplaces: ["gilt"], query: "gucci loafers", max_results: 5, max_age: 0 });
    expect(r.marketplaces[0]).toMatchObject({ marketplace: "gilt", status: "ok" });
    expect(r.results[0]).toMatchObject({ marketplace: "gilt", url: expect.stringMatching(/^https:\/\/www\.gilt\.com\/p\//) });
  });
});
