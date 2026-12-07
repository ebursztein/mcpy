/** Which shopping tools score their rows: the searches do; shopping_similar ranks by its own rules and must not pay for scores. */

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ContentKind, HttpMethod, PageFormat, ShoppingCardsInputSchema, ShoppingFashionInputSchema } from "mcpy";
import type { DecisionProvider } from "mcpy/providers";
import { fakePages, fixture, page, testMcpy } from "../helpers.js";

const fx = (name: string) => fixture(`shopping/fashion/${name}`);
const keys = (schema: z.ZodType) => Object.keys((z.toJSONSchema(schema, { io: "input" }) as { properties: object }).properties);

function setup() {
  const pages = fakePages("direct", (r) => {
    const content = r.url.startsWith("https://poshmark.com/search") ? fx("poshmark-search.html") : r.url.startsWith("https://poshmark.com/listing/") ? fx("poshmark-item.html") : "<html><body>nothing</body></html>";
    return page({ url: r.url, finalUrl: r.url, content, contentType: "text/html", kind: ContentKind.Html, format: PageFormat.Html });
  });
  const decide = vi.fn<DecisionProvider["decide"]>(async (req) => Object.fromEntries(Object.keys(req.questions).map((id) => [id, { type: "yes_no" as const, probability: 0.9 }])));
  const provider: DecisionProvider = { id: "fake", costPerCall: 0.001, decide };
  return { decide, mcpy: testMcpy({ pages: [{ ...pages, capabilities: { methods: [HttpMethod.Post], headers: true } }], decisions: [provider] }).mcpy };
}

describe("match scores by tool", () => {
  it("shopping_cards and shopping_fashion take wanted and min_match", () => {
    for (const schema of [ShoppingCardsInputSchema, ShoppingFashionInputSchema]) expect(keys(schema)).toEqual(expect.arrayContaining(["wanted", "min_match"]));
  });

  it("shopping_fashion scores its rows on what the caller wants", async () => {
    const { mcpy, decide } = setup();
    const r = await mcpy.shoppingFashion({ marketplaces: ["poshmark"], query: "chanel", grade: "good", wanted: "a pair of Chanel flats" });
    expect(r.results.length).toBeGreaterThan(0);
    expect(r.results.every((l) => l.match === 0.9)).toBe(true);
    expect(r.match_status).toBe("scored");
    expect(JSON.stringify(decide.mock.calls[0]![0].questions)).toContain("a pair of Chanel flats");
  });

  it("shopping_similar never asks the model", async () => {
    const { mcpy, decide } = setup();
    const r = await mcpy.shoppingSimilar({ marketplace: "poshmark", id: "6b074b948b21c8ee56c84f94", marketplaces: ["poshmark"] });
    expect(r.results.length).toBeGreaterThan(0);
    expect(decide).not.toHaveBeenCalled();
    expect(r.results.some((l) => "match" in l)).toBe(false);
  });
});
