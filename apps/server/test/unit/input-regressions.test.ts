/**
 * Server regressions, 2026-11-26. Never delete one.
 *
 * - GET query strings were typed by three global name lists, so shopping's
 *   lists (marketplaces, condition, language...) arrived as one string and
 *   were refused; each route now reads its query by its own schema.
 * - Error rows kept only the code: what was wrong (which parameter) was lost.
 *   They now keep what the caller was told.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorBodySchema, ErrorCode, RestRoute, SearchInputSchema, ShoppingCardsInputSchema, ShoppingFashionInputSchema, ShoppingSearchInputSchema } from "mcpy";
import { fromQuery } from "../../src/query.js";
import { UsageRoute } from "../../src/usage/api.js";
import { UsageLogResultSchema } from "../../src/usage/schema.js";
import { call, makeEnv, rpc, stubNetwork, usageNamespace } from "./harness.js";

const q = (s: string) => new URLSearchParams(s);

describe("GET query strings are read by the route's schema", () => {
  it("splits shopping lists, comma-separated or repeated", () => {
    expect(fromQuery(q("query=lotus&marketplaces=ebay,cardmarket&condition=used&condition=new"), ShoppingSearchInputSchema)).toEqual({
      query: "lotus",
      marketplaces: ["ebay", "cardmarket"],
      condition: ["used", "new"],
    });
  });

  it("reads language as a list on shopping_cards and as one value on web_search", () => {
    expect(fromQuery(q("language=en,ja"), ShoppingCardsInputSchema)).toEqual({ language: ["en", "ja"] });
    expect(fromQuery(q("language=fr"), SearchInputSchema)).toEqual({ language: "fr" });
  });

  it("reads numbers (with decimals), booleans and JSON maps, and never the key", () => {
    expect(fromQuery(q("min_price=12.5&max_results=20&attributes={\"Set\":[\"Base\"]}&key=secret"), ShoppingSearchInputSchema)).toEqual({
      min_price: 12.5,
      max_results: 20,
      attributes: { Set: ["Base"] },
    });
  });

  it("reads shopping_fashion's size and color as lists and its grade as one value", () => {
    expect(fromQuery(q("query=loafers&size=8,8.5&color=black&grade=good"), ShoppingFashionInputSchema)).toEqual({ query: "loafers", size: ["8", "8.5"], color: ["black"], grade: "good" });
  });

  it("passes unknown parameters through, for the schema to refuse", () => {
    expect(fromQuery(q("query=x&junk=1"), SearchInputSchema)).toEqual({ query: "x", junk: "1" });
  });
});

describe("over REST", () => {
  beforeEach(() => void stubNetwork());
  afterEach(() => vi.unstubAllGlobals());
  const errorOf = async (res: Response) => ErrorBodySchema.parse(await res.json()).error;

  it("accepts a GET shopping search with several marketplaces", async () => {
    const res = await call(`${RestRoute.Shopping}?query=lotus&marketplaces=ebay,mercari_jp&max_results=5`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { marketplaces: { marketplace: string }[] }).marketplaces.map((m) => m.marketplace)).toEqual(["ebay", "mercari_jp"]);
  });

  it("refuses an unknown parameter by GET and by POST", async () => {
    const get = await errorOf(await call(`${RestRoute.Search}?query=rust&junk=1`));
    const post = await errorOf(await call(RestRoute.Search, { body: { query: "rust", junk: 1 } }));
    for (const e of [get, post]) expect(e).toMatchObject({ code: ErrorCode.InvalidInput, message: "unsupported parameter", details: ["junk: unsupported parameter"] });
  });
});

describe("the usage log records why a call failed", () => {
  beforeEach(() => {
    stubNetwork();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps the message and details of REST and MCP errors, bad input included", async () => {
    const env = makeEnv({ USAGE: usageNamespace() });
    await call(RestRoute.Search, { env, body: { query: "rust", junk: 1 } });
    await rpc("tools/call", { name: "shopping_search", arguments: { marketplaces: ["cardmarket"], query: "lotus", game: "mtg" } }, { env });
    const log = UsageLogResultSchema.parse(await (await call(`${UsageRoute.Log}?errors_only=true`, { env })).json());
    expect(log.calls.map((c) => [c.transport, c.tool, c.error, c.error_detail])).toEqual([
      ["mcp", "shopping", ErrorCode.InvalidInput, "unsupported parameter | game: unsupported here, use shopping_cards"],
      ["rest", "search", ErrorCode.InvalidInput, "unsupported parameter | junk: unsupported parameter"],
    ]);
  });
});
