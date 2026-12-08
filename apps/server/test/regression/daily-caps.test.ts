// deepmine's server-key cap was left at $5 after its usage settled at under
// $0.50 a day: a runaway poller could spend 10x its normal day. Server keys stay
// at $1 a day or less unless this ceiling is raised on purpose.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const MAX_CLIENT_CAP_USD = 1;
const ConfigSchema = z.object({
  env: z.record(z.string(), z.object({ vars: z.object({ DAILY_BUDGET_USD: z.string().optional(), CLIENT_DAILY_BUDGETS_USD: z.string().default("") }) })),
});

// wrangler.jsonc only uses whole-line comments; anything else fails JSON.parse.
const text = readFileSync(new URL("../../wrangler.jsonc", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "");
const { env } = ConfigSchema.parse(JSON.parse(text));

describe("daily caps in wrangler.jsonc", () => {
  it.each(Object.entries(env))("%s caps every server key at $1 a day or less", (_name, { vars }) => {
    const caps = vars.CLIENT_DAILY_BUDGETS_USD.split(",").filter(Boolean).map((pair) => Number(pair.split(":")[1]));
    for (const cap of [...caps, Number(vars.DAILY_BUDGET_USD ?? 0)]) expect(cap).toBeLessThanOrEqual(MAX_CLIENT_CAP_USD);
  });
});
