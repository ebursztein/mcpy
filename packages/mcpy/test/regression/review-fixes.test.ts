/**
 * 2026-11-27, from the review of the Shopishka port and the Hono server.
 * Never delete these.
 */

import { describe, expect, it } from "vitest";
import { ContentKind, HttpMethod, PageFormat } from "mcpy";
import { fakePages, fixture, page, testMcpy } from "../helpers.js";
import { sizeMatches } from "../../src/services/shopping/filters.js";
import { PhotoMimeSchema } from "../../src/services/shopping/item-schema.js";
import { defectsIn, gradeOf, measurementsIn, sellerClaim } from "../../src/sites/fashion/grades.js";

const fx = (name: string) => fixture(`shopping/fashion/${name}`);

/** The RealReal answering an item with `attributes` extra, and searches from its fixture. */
function therealreal(attributes: { label: string; values: string[] }[]) {
  const item = JSON.parse(fx("therealreal-item.json")) as { data: { product: { attributes: object[] } } };
  item.data.product.attributes.push(...attributes.map((a) => ({ ...a, type: "text", measurement: false })));
  const pages = fakePages("direct", (r) =>
    page({ url: r.url, finalUrl: r.url, content: String(r.body).includes("McpyDetail") ? JSON.stringify(item) : fx("therealreal-search.json"), contentType: "application/json", kind: ContentKind.Json, format: PageFormat.Html }),
  );
  return [{ ...pages, capabilities: { methods: [HttpMethod.Post], headers: true } }];
}

describe("shopping_similar on an item with rich details", () => {
  // It re-parsed the item as a search listing, whose details are fewer and shorter: internal error.
  it.each([
    ["eleven more details", Array.from({ length: 11 }, (_, i) => ({ label: `Feature ${i}`, values: [`value ${i}`] }))],
    ["a 250-character detail", [{ label: "Notes", values: ["x".repeat(250)] }]],
  ])("answers with %s, the source's details clipped as a search row's", async (_label, attributes) => {
    const { mcpy } = testMcpy({ pages: therealreal(attributes) });
    const r = await mcpy.shoppingSimilar({ marketplace: "therealreal", id: "chanel-classic-small-double-flap-xdfk9", marketplaces: ["therealreal"] });
    const details = Object.values(r.source.details ?? {});
    expect(details.length).toBeLessThanOrEqual(10);
    expect(details.every((v) => v.length <= 200)).toBe(true);
  });
});

const ITEM = "https://poshmark.com/listing/Vintage-Chanel-Quilted-Flap-Bag-Aged-Calfskin-Chain-6b074b948b21c8ee56c84f94";
const poshmark = () => [fakePages("direct", (r) => page({ url: r.url, finalUrl: r.url, content: fx("poshmark-item.html"), contentType: "text/html", kind: ContentKind.Html, format: PageFormat.Html }))];

describe("shopping_item photos", () => {
  // An image CDN that negotiates sent AVIF (any image/* was asked for and accepted), and
  // MCP clients that show only JPEG, PNG, WebP and GIF may refuse the whole result.
  it.each(["image/avif", "image/svg+xml", "image/x-weird type"])("reports a %s photo as a failure, never attaching it or failing the item", async (type) => {
    const accepts: string[] = [];
    const fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      accepts.push(new Headers(init?.headers).get("accept") ?? "");
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": type } });
    }) as typeof globalThis.fetch;
    const { mcpy } = testMcpy({ pages: poshmark(), fetch });
    const r = await mcpy.shoppingItem({ url: ITEM });
    expect(r.photos).toBeUndefined();
    expect(r.photo_failures?.[0]?.reason).toMatch(/^not a JPEG, PNG, WebP or GIF image/);
    expect(accepts[0]).toBe(PhotoMimeSchema.options.join(","));
  });

  it("reads image/jpg as JPEG", async () => {
    const fetch = (async () => new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200, headers: { "content-type": "image/jpg" } })) as typeof globalThis.fetch;
    const { mcpy } = testMcpy({ pages: poshmark(), fetch });
    expect((await mcpy.shoppingItem({ url: ITEM })).photos?.[0]?.mime_type).toBe("image/jpeg");
  });
});

describe("fashion text readers", () => {
  it("matches a size inside a multi-system label, and never a letter size inside another", () => {
    expect(sizeMatches(["EU 38 / US 8"], ["8"])).toBe(true);
    expect(sizeMatches(["EU 38 / US 8"], ["US 8"])).toBe(true);
    expect(sizeMatches(["8.5 M"], ["8.5"])).toBe(true);
    expect(sizeMatches(["XS M"], ["M"])).toBe(false);
    expect(sizeMatches(["8 M"], ["M"])).toBe(false);
    expect(sizeMatches(["M"], ["m"])).toBe(true);
  });

  it("grades by the first grade phrase, never a negated one", () => {
    expect(gradeOf("Brand new, like new")).toBe("new");
    expect(gradeOf("Very good. New heel taps")).toBe("very_good");
    expect(gradeOf("Not new with tags, worn twice")).toBeUndefined();
    expect(gradeOf("Like new")).toBe("excellent");
  });

  it("finds no claim in a brand name or a negated phrase", () => {
    expect(sellerClaim("Brand New Balance 550")).toBeUndefined();
    expect(sellerClaim("Not new with tags, worn twice")).toBeUndefined();
    expect(sellerClaim("This is not in good condition")).toBeUndefined();
    expect(sellerClaim("Brand new New Balance 550")).toBe("Brand new");
  });

  it("does not take everyday words for disclosed wear", () => {
    expect(defectsIn("Perfect for everyday wear. Only worn once.")).toBeUndefined();
    expect(defectsIn("Light wear on the soles. Worn edges at the corners.")).toEqual(["Light wear on the soles.", "Worn edges at the corners."]);
  });

  it("reads one number per measurement", () => {
    expect(measurementsIn("Size 8 3 inch heel")).toEqual({ Heel: "3 inch" });
    expect(measurementsIn("3 1/2 inch heel")).toEqual({ Heel: "3 1/2 inch" });
    expect(measurementsIn("3½ in heel")).toEqual({ Heel: "3½ in" });
  });
});
