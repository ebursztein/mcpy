// 2026-12-07: web_search fell back serpent -> firecrawl -> brightdata. Firecrawl
// charges 2 credits per 10 results (~$0.016 for 12), 26x Serpent and 10x Bright
// Data, and was mostly paid when Serpent had found nothing: 18 searches in a week
// paid all three sources for zero results, and the ChatGPT key ran out its daily
// cap. Firecrawl stays a page source; search no longer uses it.
import { readFileSync } from "node:fs";
import { ProviderId } from "mcpy/providers";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { loadEnv } from "../../src/env.js";

const ConfigSchema = z.object({
  vars: z.object({ SEARCH_PROVIDERS: z.string().optional() }),
  env: z.record(z.string(), z.object({ vars: z.object({ SEARCH_PROVIDERS: z.string().optional() }) })),
});
// wrangler.jsonc only uses whole-line comments; anything else fails JSON.parse.
const text = readFileSync(new URL("../../wrangler.jsonc", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "");
const config = ConfigSchema.parse(JSON.parse(text));
const deployments = [["default", config.vars], ...Object.entries(config.env).map(([name, e]) => [name, e.vars] as const)] as const;

describe("search sources", () => {
  it("leave Firecrawl out by default", () => {
    expect(loadEnv({}).SEARCH_PROVIDERS).not.toContain(ProviderId.Firecrawl);
  });

  it.each(deployments)("leave Firecrawl out in the %s deployment", (_name, vars) => {
    expect(loadEnv({ SEARCH_PROVIDERS: vars.SEARCH_PROVIDERS }).SEARCH_PROVIDERS).toEqual([ProviderId.Serpent, ProviderId.BrightData]);
  });

  it("keep Firecrawl as a page source", () => {
    expect(loadEnv({}).PAGE_PROVIDERS).toContain(ProviderId.Firecrawl);
  });
});
