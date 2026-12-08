/**
 * Regression (2026-12-08, production): miningpoolstats.stream went down (Cloudflare 526, its
 * origin's certificate refused) and took every coin's network figures with it: it was the only
 * live source of hashrate, difficulty and block time. crypto_market still answered BTC, from
 * prices alone, with no hashprice and nothing saying so, which a caller can read as a quiet network.
 *
 * Now BTC and LTC are read live from their own explorers too (mempool.space, litecoinspace.org),
 * an explorer that has fallen behind is refused rather than served, and a mined coin whose network
 * figures no source could give lists them under `unavailable`, never leaving them silently absent.
 */

import { describe, expect, it } from "vitest";
import { NetworkFigure } from "mcpy";
import { mempool, miningPoolStats } from "mcpy/providers";
import { isCurrent } from "../../src/providers/mempool/live.js";
import { fixture, stubFetch, testMcpy } from "../helpers.js";
import { json } from "../contract/call.js";
import { dayBefore, live, NOW, past } from "../unit/crypto-fakes.js";

const DAY_S = 86_400;
const todayStartS = () => Math.floor(Date.now() / 1000 / DAY_S) * DAY_S;

/** The recorded hashrate reply, its daily points moved so the newest is `newestDaysAgo` days before today's start. */
function hashrates(name: string, newestDaysAgo: number) {
  const body = JSON.parse(fixture(name)) as { hashrates: { timestamp: number }[] };
  const n = body.hashrates.length;
  body.hashrates.forEach((h, i) => (h.timestamp = todayStartS() - (newestDaysAgo + n - 1 - i) * DAY_S));
  return body;
}

/** The network as it was: MiningPoolStats down, the explorers answering with points `newestDaysAgo` old. */
function network(newestDaysAgo = 0) {
  return stubFetch((url) => {
    if (url.includes("miningpoolstats")) return new Response("error code: 526", { status: 526 });
    const [file] = url.includes("litecoinspace") ? ["litecoinspace-ltc"] : ["mempool-btc"];
    if (url.endsWith("/api/v1/mining/hashrate/3d")) return json(hashrates(`crypto/${file}-hashrate-3d.json`, newestDaysAgo));
    if (url.endsWith("/api/v1/difficulty-adjustment")) return json(fixture(`crypto/${file}-difficulty-adjustment.json`));
    return new Response("not found", { status: 404 });
  });
}

/** What the recorded explorer replies state. */
const recorded = (file: string) => {
  const rate = JSON.parse(fixture(`crypto/${file}-hashrate-3d.json`)) as { currentHashrate: number; currentDifficulty: number };
  const { timeAvg } = JSON.parse(fixture(`crypto/${file}-difficulty-adjustment.json`)) as { timeAvg: number };
  return { network_hashrate_hs: rate.currentHashrate, difficulty: rate.currentDifficulty, block_time_s: timeAvg / 1000 };
};

const prices = live("prices", {
  coins: [
    { symbol: "BTC", name: "Bitcoin", asOf: NOW, priceUsd: 46_369, marketCapUsd: 9.3e11 },
    { symbol: "LTC", name: "Litecoin", asOf: NOW, priceUsd: 60, marketCapUsd: 4.5e9 },
    { symbol: "ETH", name: "Ethereum", asOf: NOW, priceUsd: 1_500, marketCapUsd: 1.8e11 },
  ],
});
// What BTC's miners received per block lately: 3.125 subsidy (fees come with the day's figure).
const history = past("history", [{ symbol: "BTC", date: dayBefore(1), blocks: 144, issuedCoins: 450, feesCoins: 3 }]);

const mcpyOver = (fetch: typeof globalThis.fetch) =>
  testMcpy({ fetch, crypto: [history, mempool({ readTimeoutMs: 1_000 }), prices, miningPoolStats()], retry: { retries: 0, baseDelayMs: 1, maxDelayMs: 1 } }).mcpy;

describe("crypto_market with MiningPoolStats down", () => {
  it("still gives BTC and LTC their hashrate, difficulty, block time and hashprice, from the explorers", async () => {
    const { fetch } = network();
    const r = await mcpyOver(fetch).cryptoMarket({ symbols: ["BTC", "LTC"] });
    const [btc, ltc] = r.coins;
    const want = recorded("mempool-btc");
    expect(btc).toMatchObject(want);
    // 3.125 coins a block lately, at the live block time; price × coins ÷ hashrate.
    const coins = (450 / 144) * (DAY_S / want.block_time_s);
    expect(btc.hashprice_usd_per_hs_day).toBeCloseTo((46_369 * coins) / want.network_hashrate_hs, 30);
    expect(btc).not.toHaveProperty("unavailable");
    expect(ltc).toMatchObject(recorded("litecoinspace-ltc"));
  });

  it("refuses an explorer that has fallen behind, and says which figures are unavailable", async () => {
    const { fetch } = network(3);
    const r = await mcpyOver(fetch).cryptoMarket({ symbols: ["BTC", "ETH"] });
    const [btc, eth] = r.coins;
    expect(btc.price_usd).toBe(46_369);
    expect(btc).not.toHaveProperty("network_hashrate_hs");
    expect(btc.unavailable).toEqual([NetworkFigure.NetworkHashrate, NetworkFigure.Difficulty, NetworkFigure.BlockTime, NetworkFigure.Hashprice]);
    // ETH is not mined: nothing is missing.
    expect(eth).not.toHaveProperty("unavailable");
  });

  it("does not ask the explorers about coins they do not know", async () => {
    const { fetch, calls } = network();
    await mcpyOver(fetch).cryptoMarket({ symbols: ["ETH"] });
    expect(calls.filter((c) => /mempool|litecoinspace/.test(c.url))).toEqual([]);
  });

  it("marks today's live day in crypto_coin the same way", async () => {
    const { fetch } = network(3);
    const r = await mcpyOver(fetch).cryptoCoin({ symbols: ["BTC"] });
    expect(r.coins[0].days.at(-1)?.unavailable).toContain(NetworkFigure.Hashprice);
  });
});

describe("an explorer's freshness", () => {
  const at = (iso: string) => [{ timestamp: Date.parse(iso) / 1000, avgHashrate: 1 }];
  const now = Date.parse("2026-12-08T00:30:00Z");
  it("accepts today's point, and yesterday's just after midnight", () => {
    expect(isCurrent(at("2026-12-08T00:00:00Z"), now)).toBe(true);
    expect(isCurrent(at("2026-12-07T00:00:00Z"), now)).toBe(true);
  });
  it("refuses an older one, and none at all", () => {
    expect(isCurrent(at("2026-12-06T00:00:00Z"), now)).toBe(false);
    expect(isCurrent([], now)).toBe(false);
  });
});
