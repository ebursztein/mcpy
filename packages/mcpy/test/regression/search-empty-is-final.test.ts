// 2026-12-10: web_search paid Bright Data ($0.0015-0.003) after every empty Serpent
// answer ($0.0006). Over three days 87 searches fell through and 13 found anything;
// empty news searches took ~38 s. An empty answer is now final; a failing source
// (Serpent's 402 when its prepaid credit runs out, an outage, a timeout) still moves on.
import { describe, expect, it } from "vitest";
import { ErrorCode } from "mcpy";
import { ProviderFailure } from "../../src/errors.js";
import { fakeSearch, testMcpy } from "../helpers.js";

const hit = [{ url: "https://example.com/", title: "Hit", snippet: "" }];

describe("an empty search answer is final", () => {
  it("does not pay the fallback source when the first finds nothing", async () => {
    const first = fakeSearch("first", [], 0.0006);
    const fallback = fakeSearch("fallback", hit, 0.0015);
    const r = await testMcpy({ search: [first, fallback] }).mcpy.search({ query: "zcash nu8 emergency", type: "news", recency: "day" });
    expect(r.results).toEqual([]);
    expect([first.calls, fallback.calls]).toEqual([1, 0]);
    expect(r.meta.cost_usd).toBeCloseTo(0.0006, 6);
  });

  it("moves on when the first source is out of credit (HTTP 402)", async () => {
    const first = fakeSearch("first", new ProviderFailure(ErrorCode.UpstreamFailed, "insufficient_credits: out of credit", 402), 0.0006);
    const fallback = fakeSearch("fallback", hit, 0.0015);
    const r = await testMcpy({ search: [first, fallback] }).mcpy.search({ query: "bitcoin miners" });
    expect(r.results.map((h) => h.title)).toEqual(["Hit"]);
    expect([first.calls, fallback.calls]).toEqual([1, 1]);
  });
});
