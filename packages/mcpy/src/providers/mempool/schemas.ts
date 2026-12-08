import { z } from "zod";

/**
 * One retarget of /api/v1/mining/difficulty-adjustments/{period} (mempool.space for BTC,
 * litecoinspace.org for LTC, the same software; verified live 2026-11-25), newest first:
 * [block time (Unix seconds), block height, the new difficulty, its ratio to the previous one].
 */
export const AdjustmentSchema = z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative(), z.number().finite().positive(), z.number().finite()]);
export type Adjustment = z.infer<typeof AdjustmentSchema>;

export const AdjustmentsResponseSchema = z.array(AdjustmentSchema);

/**
 * /api/v1/mining/hashrate/3d (verified live 2026-12-08 on both explorers): the network's current
 * hashrate and difficulty, and its average hashrate on each of the last days, newest last, each
 * stamped with its day's start (Unix seconds). The newest day shows how far the explorer has indexed.
 */
export const HashrateResponseSchema = z.object({
  hashrates: z.array(z.object({ timestamp: z.number().int().positive(), avgHashrate: z.number().finite() })),
  currentHashrate: z.number().finite().positive(),
  currentDifficulty: z.number().finite().positive(),
});
export type HashrateResponse = z.infer<typeof HashrateResponseSchema>;

/** /api/v1/difficulty-adjustment: timeAvg is the average block time of the current retarget period, in ms. */
export const DifficultyAdjustmentSchema = z.object({
  timeAvg: z.number().finite().positive(),
});
