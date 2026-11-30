/**
 * 2026-11-30: eBay drops an aspect value it does not know without saying so:
 * Model:{Sony PlayStation 5 Pro} and Model:{Zzzz Nope} answered the same 28
 * rows as no filter, reported as applied. When it accepts a value, the
 * aspect's counts hold only the requested values. Never delete these.
 */

import { describe, expect, it } from "vitest";
import { ContentKind, PageFormat } from "mcpy";
import { browseParams } from "../../src/sites/ebay/browse-query.js";
import { fakePages, page, testMcpy } from "../helpers.js";
import { fixture, query } from "../shopping/site-harness.js";

type Aspects = Record<string, string[]>;
const run = (attributes: Record<string, string[]>, aspects: Aspects | undefined, extra: object = {}) => {
  const body = JSON.parse(fixture("ebay-americas/browse-formats.json"));
  if (aspects) {
    body.refinement = { aspectDistributions: Object.entries(aspects).map(([localizedAspectName, values]) => ({ localizedAspectName, aspectValueDistributions: values.map((localizedAspectValue) => ({ localizedAspectValue, matchCount: 1 })) })) };
  }
  const content = JSON.stringify(body);
  const pages = { ...fakePages("direct", (req) => page({ url: req.url, finalUrl: req.url, content, contentType: "application/json", kind: ContentKind.Json, format: PageFormat.Html })), capabilities: { headers: true } };
  return testMcpy({ pages: [pages] }).mcpy.shopping({ marketplaces: ["ebay"], query: "PS5 Pro", category: "139971", attributes, ...extra });
};
const MODELS = ["Sony PlayStation 4 Pro", "Sony PlayStation 5 Blu-Ray Edition"];

describe("attributes eBay did not apply", () => {
  it("asks for the aspect counts when attributes are sent, and not otherwise", () => {
    const params = (q: object) => browseParams(query(q), { currency: "USD" }).params.get("fieldgroups");
    expect(params({ category: "1", attributes: { Model: ["x"] } })).toBe("MATCHING_ITEMS,ASPECT_REFINEMENTS");
    expect(params({ category: "1" })).toBeNull();
    expect(params({ attributes: { Model: ["x"] } })).toBeNull();
    expect(params({ category: "1", attributes: { Model: ["x"] }, facets: true })).toBe("MATCHING_ITEMS,ASPECT_REFINEMENTS,CATEGORY_REFINEMENTS");
  });

  it.each<[string, Record<string, string[]>, Aspects | undefined]>([
    ["an unknown value", { Model: ["Sony PlayStation 5 Pro"] }, { Model: MODELS }],
    ["an unknown attribute", { Nope: ["x"] }, { Model: MODELS }],
    ["one of two attributes unknown", { Platform: ["Sony PlayStation 5"], Model: ["Zzzz"] }, { Platform: ["Sony PlayStation 5"], Model: MODELS }],
    ["no counts to check against", { Model: ["Sony PlayStation 4 Pro"] }, undefined],
  ])("reports attributes ignored for %s, and still returns the rows", async (_label, attributes, aspects) => {
    const r = await run(attributes, aspects);
    expect(r.marketplaces[0]!.ignored).toEqual(["attributes"]);
    expect(r.results).toHaveLength(7);
  });

  it.each<[string, Record<string, string[]>, Aspects]>([
    ["a known value", { Platform: ["Sony PlayStation 5"] }, { Platform: ["Sony PlayStation 5"], Model: MODELS }],
    ["a known value beside an unknown one", { Platform: ["Sony PlayStation 5", "Zzzz"] }, { Platform: ["Sony PlayStation 5"] }],
  ])("does not for %s", async (_label, attributes, aspects) => {
    expect((await run(attributes, aspects)).marketplaces[0]!.ignored).toBeUndefined();
  });

  it("does not report facets that were not asked for", async () => {
    expect((await run({ Model: [MODELS[0]!] }, { Model: [MODELS[0]!] })).marketplaces[0]!.facets).toBeUndefined();
  });
});
