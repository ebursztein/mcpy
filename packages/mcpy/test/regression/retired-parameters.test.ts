/**
 * 2026-12-03: max_products was removed from shopping_search and shopping_cards
 * and became an invalid_input error. ChatGPT and Claude desktop keep the tool
 * list they saw when the connector was added, so they kept sending it and every
 * search failed until someone refreshed the connector. A retired tuning knob is
 * now accepted and ignored; filters that moved are still refused (see
 * shopping-cards-split.test.ts).
 *
 * 2026-12-07: web_search mode=thorough (pay every source on each search) was
 * removed; a saved tool list that still sends mode gets an ordinary search.
 */

import { describe, expect, it } from "vitest";
import { ShoppingCardsInputSchema } from "../../src/services/shopping/cards.js";
import { SearchInputSchema } from "../../src/schemas.js";
import { ShoppingSearchInputSchema } from "../../src/services/shopping/schema.js";
import { fakeSearch, testMcpy } from "../helpers.js";

const schemas = Object.entries({ shopping_search: ShoppingSearchInputSchema, shopping_cards: ShoppingCardsInputSchema });

describe("retired shopping parameters", () => {
  it.each(schemas)("%s accepts and drops max_products", (_tool, schema) => {
    const parsed = schema.safeParse({ marketplaces: ["ebay"], query: "ps5", max_products: 3 });
    expect(parsed.success).toBe(true);
    expect(parsed.data).not.toHaveProperty("max_products");
  });

  it.each(schemas)("%s does not advertise max_products", (_tool, schema) => {
    const json = schema["~standard"].jsonSchema.input({ target: "draft-2020-12" }) as { properties?: object; additionalProperties?: unknown };
    expect(Object.keys(json.properties ?? {})).not.toContain("max_products");
    expect(json.additionalProperties).toBe(false);
  });

  it("still refuses a parameter it never took", () => {
    expect(ShoppingSearchInputSchema.safeParse({ marketplaces: ["ebay"], query: "ps5", max_product: 3 }).success).toBe(false);
  });

  it("an old caller's search runs instead of failing", async () => {
    const { mcpy } = testMcpy({ pages: [] });
    const result = await mcpy.shopping({ marketplaces: ["ebay"], query: "ps5", max_products: 3 } as never).catch((e: { code?: string }) => e);
    expect(result).not.toMatchObject({ code: "invalid_input" });
  });
});

describe("retired web_search mode", () => {
  it("is no longer advertised", () => {
    const json = SearchInputSchema["~standard"].jsonSchema.input({ target: "draft-2020-12" }) as { properties?: object };
    expect(Object.keys(json.properties ?? {})).not.toContain("mode");
  });

  it("mode=thorough asks one source, like any search", async () => {
    const a = fakeSearch("a", [{ url: "https://a.example/", title: "A", snippet: "" }]);
    const b = fakeSearch("b", [{ url: "https://b.example/", title: "B", snippet: "" }]);
    const { mcpy } = testMcpy({ search: [a, b] });
    const r = await mcpy.search({ query: "q", mode: "thorough" } as never);
    expect(r.results.map((h) => h.url)).toEqual(["https://a.example/"]);
    expect(b.calls).toBe(0);
  });
});
