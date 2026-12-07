/** shopping_cards: shopping_search plus the card parts, on the same service. */

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ContentKind, PageFormat, ShoppingCardsInputSchema, ShoppingSearchInputSchema } from "mcpy";
import { fakePages, page, testMcpy } from "../helpers.js";

const html = (content: string, url: string) => page({ url, finalUrl: url, content, contentType: "text/html", kind: ContentKind.Html, format: PageFormat.Html });
const keys = (schema: z.ZodType) => Object.keys((z.toJSONSchema(schema, { io: "input" }) as { properties: object }).properties);

describe("shopping_cards", () => {
  it("takes the card parts that shopping_search no longer lists, and leaves out condition", () => {
    for (const k of ["game", "card_condition", "language", "max_products"]) expect(keys(ShoppingSearchInputSchema)).not.toContain(k);
    expect(keys(ShoppingCardsInputSchema)).toEqual(expect.arrayContaining(["game", "card_condition", "language", "attributes", "facets", "cursor"]));
    expect(keys(ShoppingCardsInputSchema)).not.toContain("condition");
    expect(keys(ShoppingCardsInputSchema)).not.toContain("max_products");
  });

  it("searches the game asked for on a card marketplace", async () => {
    const { mcpy } = testMcpy({ pages: [fakePages("direct", (r) => html("<html><body>nothing here</body></html>", r.url))] });
    const r = await mcpy.shoppingCards({ marketplaces: ["cardmarket"], query: "black lotus", game: "mtg" });
    expect(r.marketplaces[0]!.search_url).toContain("/en/Magic/Products/Search");
  });

  it("refuses min_price above max_price like shopping_search", async () => {
    const { mcpy } = testMcpy({ pages: [] });
    const err = await mcpy.shoppingCards({ marketplaces: ["cardmarket"], query: "x", min_price: 10, max_price: 5 }).catch((e: Error) => e);
    expect((err as { code?: string }).code).toBe("invalid_input");
  });
});
