/**
 * mcpy: web tools for agents behind one typed API.
 *
 *   import { createMcpy } from "mcpy";
 *   import { direct, firecrawl } from "mcpy/providers";
 *
 *   const mcpy = createMcpy({ pages: [direct(), firecrawl({ apiKey })] });
 *   const page = await mcpy.fetch({ url: "https://example.com" });
 */

export { Mcpy, type CallContext } from "./mcpy.js";
export { createMcpy, McpyConfigSchema, type McpyConfig, type McpyOptions } from "./create.js";
export { RestRoute, ToolName, ToolNameSchema } from "./api/routes.js";
export { advertised, invalidInput, strictInput, UNSUPPORTED_PARAMETER } from "./api/input.js";
export { MAX_GREP_OUTPUT_CHARS, MAX_SNIPPET_CHARS } from "./api/operations.js";
export type { ScriptPage, ScriptRunner } from "./api/script.js";
export * from "./enums.js";
export * from "./schemas.js";
export { McpyError, toMcpyError } from "./errors.js";
export { CacheInspectionSchema, type CacheInspection } from "./cache/inspect.js";
export { CacheTier, CacheTierSchema, LayeredCache, type KvLike, type LayeredCacheOptions, type MemoryOptions } from "./cache/layered.js";
export { EngineLimitsSchema, type Admit, type EngineLimits } from "./engine/engine.js";
export type { SpendCheck, SpendLimit, SpendTake } from "./engine/meter.js";
export type { QuotaAlert, QuotaAlertSink } from "./engine/quota.js";
export { BreakerPolicySchema, type BreakerPolicy } from "./engine/breaker.js";
export { RetryPolicySchema, type RetryPolicy } from "./http/retry.js";
export { USER_AGENTS } from "./http/user-agents.js";
export { redactSecrets } from "./http/url.js";
export type { Telemetry } from "./telemetry/telemetry.js";
export { EMPTY_SEARCH_TTL_SECONDS } from "./engine/engine.js";
export * from "./schemas-papers.js";
export * from "./schemas-crypto.js";
export * from "./schemas-realestate.js";
export * from "./schemas-realestate-fr.js";
export * from "./schemas-stocks.js";
export * from "./schemas-batch.js";
export { FETCH_BATCH_CONCURRENCY, FETCH_BATCH_DEADLINE_MS, FETCH_BATCH_PER_SITE, runFetchBatch, type FetchBatchOptions } from "./api/batch.js";
export { MAX_ABSTRACT_CHARS } from "./api/papers.js";
export * from "./services/common.js";
export * from "./services/shopping/schema.js";
export { ShoppingCardsInputSchema, type ShoppingCardsInput } from "./services/shopping/cards.js";
export * from "./services/shopping/fashion-schema.js";
export { DEFAULT_FASHION_MARKETPLACES, ShoppingFashionInputSchema, type ShoppingFashionInput } from "./services/shopping/fashion.js";
export * from "./services/shopping/item-schema.js";
export { ShoppingSimilarInputSchema, ShoppingSimilarResultSchema, type ShoppingSimilarInput, type ShoppingSimilarResult } from "./services/shopping/similar.js";
export { SimilarMode, SimilarModeSchema } from "./services/shopping/similar-rank.js";
export * from "./services/shopping/marketplace.js";
