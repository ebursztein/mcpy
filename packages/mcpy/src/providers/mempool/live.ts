/**
 * BTC's and LTC's network now, from their own explorers: the second live source of hashrate,
 * difficulty and block time beside MiningPoolStats, whose outage (2026-12-08) left every coin
 * without them. An explorer that has fallen behind is refused, never served: a stale hashrate
 * makes a wrong hashprice that looks right (owner, 2026-12-08).
 */

import type { z } from "zod";
import { ErrorCode, UserAgentProfile } from "../../enums.js";
import { ProviderFailure } from "../../errors.js";
import { HashrateUnit } from "../../schemas-crypto.js";
import type { FoundLiveCoin } from "../crypto-types.js";
import type { ProviderCall } from "../types.js";
import { DifficultyAdjustmentSchema, HashrateResponseSchema, type HashrateResponse } from "./schemas.js";

const DAY_S = 86_400;

/**
 * How many days the explorer's newest daily hashrate may lag today's start. It stamps a day at
 * its start and indexes it as blocks come in, so a current explorer shows today, or yesterday
 * just after midnight; anything older means it stopped following the chain.
 */
export const MAX_LAG_DAYS = 1;

/** Whether the explorer's newest day is recent enough to trust its figures now. */
export function isCurrent(hashrates: HashrateResponse["hashrates"], nowMs = Date.now()): boolean {
  const newest = Math.max(0, ...hashrates.map((h) => h.timestamp));
  const todayStart = Math.floor(nowMs / 1000 / DAY_S) * DAY_S;
  return newest >= todayStart - MAX_LAG_DAYS * DAY_S;
}

/** One coin as its explorer states it now. Undefined fields are left to the other sources. */
export function liveCoinOf(symbol: string, hashrate: HashrateResponse, timeAvgMs: number, asOf: string): FoundLiveCoin {
  return {
    symbol,
    asOf,
    networkHashrateHs: hashrate.currentHashrate,
    hashrateUnit: HashrateUnit.HS,
    difficulty: hashrate.currentDifficulty,
    blockTimeS: timeAvgMs / 1000,
  };
}

/** One JSON read from an explorer, given up on after `timeoutMs` (explorers sometimes stall: READ_TIMEOUT_MS). */
export async function readJson<S extends z.ZodType>(url: string, schema: S, call: ProviderCall, timeoutMs: number): Promise<z.infer<S>> {
  const signal = AbortSignal.any([call.context.signal, AbortSignal.timeout(timeoutMs)]);
  const headers = { "User-Agent": call.userAgent(UserAgentProfile.Default) };
  const { response, data } = await call.http.json({ url, headers }, schema, { ...call.context, signal });
  if (response.status >= 400) throw new ProviderFailure(ErrorCode.UpstreamFailed, `HTTP ${response.status}`, response.status);
  return data;
}

/** The coin now from the explorer at `base`; throws when it fails or has fallen behind. */
export async function readLive(symbol: string, base: string, call: ProviderCall, timeoutMs: number): Promise<FoundLiveCoin> {
  const [hashrate, adjustment] = await Promise.all([
    readJson(`${base}/api/v1/mining/hashrate/3d`, HashrateResponseSchema, call, timeoutMs),
    readJson(`${base}/api/v1/difficulty-adjustment`, DifficultyAdjustmentSchema, call, timeoutMs),
  ]);
  if (!isCurrent(hashrate.hashrates)) throw new ProviderFailure(ErrorCode.UpstreamFailed, `${symbol} explorer has fallen behind the chain`);
  return liveCoinOf(symbol, hashrate, adjustment.timeAvg, new Date().toISOString());
}
