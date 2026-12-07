import { describe, expect, it, vi } from "vitest";
import { ContentKind, PageFormat, ShoppingSort } from "mcpy";
import type { DecisionProvider, DecisionRequest } from "mcpy/providers";
import { fakePages, page, testMcpy } from "../helpers.js";
import { fixture } from "./site-harness.js";

const content = fixture("ebay-americas/browse-formats.json");
const pages = () => ({ ...fakePages("direct", (req) => page({ url: req.url, finalUrl: req.url, content, contentType: "application/json", kind: ContentKind.Json, format: PageFormat.Html })), capabilities: { headers: true } });
type Scorer = (title: string) => number;
const model = (score: Scorer, opts: { fail?: boolean; cost?: number } = {}) => {
  const requests: DecisionRequest[] = [];
  const provider: DecisionProvider = {
    id: "fake", costPerCall: opts.cost ?? 0.001,
    decide: vi.fn(async (req: DecisionRequest) => {
      requests.push(req);
      if (opts.fail) throw new Error("down");
      const listings = (req.state as { listings: Record<string, { title: string }> }).listings;
      return Object.fromEntries(Object.keys(req.questions).map((id) => [id, { type: "yes_no" as const, probability: score(listings[id]!.title) }]));
    }),
  };
  return { provider, requests };
};
const search = (provider: DecisionProvider | undefined, extra: object = {}, context: object = {}) =>
  testMcpy({ pages: [pages()], ...(provider ? { decisions: [provider] } : {}) }).mcpy.with(context).shopping({ marketplaces: ["ebay"], query: "PS5 Pro", sort: "price_low", ...extra });
const ps4 = (t: string) => (/playstation 4|ps4/i.test(t) ? 0.02 : 0.9);

describe("shopping_search match scores", () => {
  it("scores every row and keeps them all, in the order asked for", async () => {
    const plain = await search(undefined);
    const r = await search(model(ps4).provider);
    expect(r.results.map((l) => l.id)).toEqual(plain.results.map((l) => l.id));
    expect(r.results.every((l) => l.match === ps4(l.title))).toBe(true);
    expect(r.match_status).toBe("scored");
    expect(r.meta.cost_usd).toBe(0.001);
  });

  it("puts the best matches first when sorted by relevance", async () => {
    const r = await search(model(ps4).provider, { sort: ShoppingSort.Relevance });
    const scores = r.results.map((l) => l.match!);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(new Set(scores).size).toBe(2);
  });

  it("drops rows under min_match only when asked", async () => {
    const all = await search(model(ps4).provider);
    const r = await search(model(ps4).provider, { min_match: 0.5 });
    expect(r.results.length).toBeLessThan(all.results.length);
    expect(r.results.every((l) => l.match! >= 0.5)).toBe(true);
    expect(r.marketplaces[0]!.results).toBe(r.results.length);
  });

  it("asks about what the caller wants, or about the query", async () => {
    const a = model(ps4);
    await search(a.provider, { wanted: "a working PS5 Pro console, not an accessory" });
    expect(JSON.stringify(a.requests[0]!.questions)).toContain("a working PS5 Pro console, not an accessory");
    const b = model(ps4);
    await search(b.provider);
    expect(JSON.stringify(b.requests[0]!.questions)).toContain("PS5 Pro");
  });

  it("sends the model the listing and nothing about the seller", async () => {
    const m = model(ps4);
    await search(m.provider);
    const rows = Object.values((m.requests[0]!.state as { listings: Record<string, object> }).listings);
    for (const row of rows) for (const key of Object.keys(row)) expect(["title", "price", "condition"]).toContain(key);
  });

  it("returns the rows unscored when the model is down, and says so", async () => {
    const r = await search(model(ps4, { fail: true }).provider, { min_match: 0.5 });
    expect(r.results).toHaveLength(7);
    expect(r.results.every((l) => l.match === undefined)).toBe(true);
    expect(r.match_status).toBe("unscored");
  });

  it("scores nothing once the client's cap is reached", async () => {
    const m = model(ps4);
    const r = await search(m.provider, {}, { spendLimit: { allows: async () => false, record: async () => undefined } });
    expect(m.provider.decide).not.toHaveBeenCalled();
    expect(r.results).toHaveLength(7);
    expect(r.match_status).toBe("unscored");
  });

  it("is absent without a model, unless it was asked for", async () => {
    expect((await search(undefined)).match_status).toBeUndefined();
    expect((await search(undefined, { wanted: "x" })).match_status).toBe("unscored");
  });
});
