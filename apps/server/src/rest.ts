/**
 * REST front door, built only on the public SDK.
 *
 *   GET|POST /v1/fetch   /v1/grep   /v1/search   /v1/papers    (same fields as the SDK)
 *   POST     /v1/fetch/batch {requests: [fetch input, ...]}  (each request counts against the rate limit;
 *                                                            needs web_fetch)
 *   GET|POST /v1/shopping[/cards|/fashion|/similar|/item]   /v1/crypto/market|coin
 *   GET|POST /v1/stocks/quote|history|fundamentals   /v1/realestate/fr/property
 *   A client given a list of tools (clients.ts) gets forbidden outside them.
 *   e.g. GET /v1/search?query=rust&type=news&recency=week&country=us&sites=github.com,lwn.net
 *   GET|POST /v1/usage  /v1/usage/log              (the caller's own usage; admins may pass client)
 *   GET      /v1/admin/dashboard                   (admin clients only: the data dash.ly.tl shows)
 *   GET      /v1/admin/providers                   (admin clients only)
 *   GET      /v1/admin/spending                    (admin clients only: today's spend per client)
 *   The other admin routes are gated by the admin role alone, not by tools: they
 *   are the operator's view of the server, and a tools list limits what a key
 *   calls, not what its role is. The dashboard reads usage, so it also needs `usage`.
 *   GET      /v1/admin/cache?cache_key=<key>       (admin clients only: one cache entry, key as logs show it)
 *
 * POST takes a JSON body; GET takes the same fields as query parameters so
 * URL-only agents can call it (query.ts reads them by the route's schema).
 * A parameter the tool does not take is refused either way. Responses are
 * JSON; errors use ErrorBody. Every /v1 response carries the rate-limit
 * policy, and every operation its cache status, cost and the client's budget
 * (call-headers.ts).
 */

import {
  CryptoCoinInputSchema,
  CryptoMarketInputSchema,
  ErrorCode,
  FETCH_BATCH_MAX_REQUESTS,
  FetchBatchInputSchema,
  FetchInputSchema,
  FrPropertyInputSchema,
  GrepInputSchema,
  McpyError,
  PaperSearchInputSchema,
  RestRoute,
  SearchInputSchema,
  ShoppingFashionInputSchema,
  ShoppingSimilarInputSchema,
  ToolName,
  ShoppingCardsInputSchema,
  ShoppingItemInputSchema,
  ShoppingSearchInputSchema,
  StockFundamentalsInputSchema,
  StockHistoryInputSchema,
  StockQuoteInputSchema,
  type McpyApi,
} from "mcpy";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import type { z } from "zod";
import { secondsUntilReset, spendingReport, spentToday } from "./budget.js";
import { budgetHeaders, rateLimitPolicyHeaders, resultHeaders, type CallBudget } from "./call-headers.js";
import { ClientRole, clientNames, configuredClients, mayUse, UsageTool, type Client } from "./clients.js";
import { accountsFor } from "./accounts/accounts.js";
import { personByClient } from "./accounts/people.js";
import { giveKeyOwnUser } from "./accounts/split-key.js";
import { Path, type AppEnv } from "./http/context.js";
import { rateKey } from "./http/person-limits.js";
import { fromQuery } from "./query.js";
import { batchSize, chargeCalls, rateLimited } from "./rate-limit.js";
import { dashboardData, UsageRoute, usageLogFor, usageSummary, type UsageDeps } from "./usage/api.js";
import { DashboardInputSchema, UsageInputSchema, UsageLogInputSchema } from "./usage/schema.js";

export const AdminRoute = { Providers: "/v1/admin/providers", Spending: "/v1/admin/spending", Cache: "/v1/admin/cache", SplitKey: "/v1/admin/keys/:id/split" } as const;

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...headers } });

export const errorResponse = (err: McpyError, headers: Record<string, string> = {}) => json(err.toJSON(), err.httpStatus, headers);

async function readInput(request: Request, url: URL, schema: z.ZodType): Promise<unknown> {
  if (request.method === "GET") return fromQuery(url.searchParams, schema);
  const body = await request.json().catch(() => undefined);
  if (body && typeof body === "object" && !Array.isArray(body)) return body;
  throw new McpyError(ErrorCode.InvalidInput, "body must be a JSON object");
}

type Operation = { tool: ToolName; schema: z.ZodType; run: (api: McpyApi, input: unknown) => Promise<unknown> };

const noAccess = (what: string) => errorResponse(new McpyError(ErrorCode.Forbidden, `this key has no access to ${what}`));

const OPERATIONS: Record<RestRoute, Operation> = {
  // The SDK validates input with zod; `never` hands it the raw value. The
  // schema tells a GET query string's lists and numbers apart.
  [RestRoute.Fetch]: { tool: ToolName.Fetch, schema: FetchInputSchema, run: (api, input) => api.fetch(input as never) },
  // A batch is fetches: a client that may fetch may batch.
  [RestRoute.FetchBatch]: { tool: ToolName.Fetch, schema: FetchBatchInputSchema, run: (api, input) => api.fetchBatch(input as never) },
  [RestRoute.Grep]: { tool: ToolName.Grep, schema: GrepInputSchema, run: (api, input) => api.grep(input as never) },
  [RestRoute.Search]: { tool: ToolName.Search, schema: SearchInputSchema, run: (api, input) => api.search(input as never) },
  [RestRoute.Papers]: { tool: ToolName.Papers, schema: PaperSearchInputSchema, run: (api, input) => api.papers(input as never) },
  [RestRoute.Shopping]: { tool: ToolName.Shopping, schema: ShoppingSearchInputSchema, run: (api, input) => api.shopping(input as never) },
  [RestRoute.ShoppingCards]: { tool: ToolName.ShoppingCards, schema: ShoppingCardsInputSchema, run: (api, input) => api.shoppingCards(input as never) },
  [RestRoute.ShoppingItem]: { tool: ToolName.ShoppingItem, schema: ShoppingItemInputSchema, run: (api, input) => api.shoppingItem(input as never) },
  [RestRoute.ShoppingFashion]: { tool: ToolName.ShoppingFashion, schema: ShoppingFashionInputSchema, run: (api, input) => api.shoppingFashion(input as never) },
  [RestRoute.ShoppingSimilar]: { tool: ToolName.ShoppingSimilar, schema: ShoppingSimilarInputSchema, run: (api, input) => api.shoppingSimilar(input as never) },
  [RestRoute.CryptoMarket]: { tool: ToolName.CryptoMarket, schema: CryptoMarketInputSchema, run: (api, input) => api.cryptoMarket(input as never) },
  [RestRoute.CryptoCoin]: { tool: ToolName.CryptoCoin, schema: CryptoCoinInputSchema, run: (api, input) => api.cryptoCoin(input as never) },
  [RestRoute.StockQuote]: { tool: ToolName.StockQuote, schema: StockQuoteInputSchema, run: (api, input) => api.stockQuote(input as never) },
  [RestRoute.StockHistory]: { tool: ToolName.StockHistory, schema: StockHistoryInputSchema, run: (api, input) => api.stockHistory(input as never) },
  [RestRoute.StockFundamentals]: { tool: ToolName.StockFundamentals, schema: StockFundamentalsInputSchema, run: (api, input) => api.stockFundamentals(input as never) },
  [RestRoute.RealEstateFrProperty]: { tool: ToolName.RealEstateFrProperty, schema: FrPropertyInputSchema, run: (api, input) => api.realestate.frProperty(input as never) },
};

type UsageRead = (client: Client, input: unknown, deps: UsageDeps) => Promise<unknown>;

/** Each usage route's input, reader and the tool a client needs for it (the dashboard reads the summary). */
const USAGE_ROUTES: Record<(typeof UsageRoute)[keyof typeof UsageRoute], { schema: z.ZodType; tool: UsageTool; read: UsageRead }> = {
  [UsageRoute.Summary]: { schema: UsageInputSchema, tool: UsageTool.Summary, read: usageSummary as UsageRead },
  [UsageRoute.Log]: { schema: UsageLogInputSchema, tool: UsageTool.Log, read: usageLogFor as UsageRead },
  [UsageRoute.Dashboard]: { schema: DashboardInputSchema, tool: UsageTool.Summary, read: dashboardData as UsageRead },
};

const adminOnly: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.get("client").role !== ClientRole.Admin) return errorResponse(new McpyError(ErrorCode.Forbidden, "admin only"));
  await next();
};

/** The client's cap and today's spend, for the budget headers; undefined without a cap or a BUDGET binding. */
function callBudget(c: Context<AppEnv>): CallBudget | undefined {
  const cap = c.get("cap");
  const budget = c.env.BUDGET;
  const name = c.get("budgetName");
  return cap !== undefined && budget ? { capUsd: cap, spentToday: () => spentToday(budget, name) } : undefined;
}

/** Our own error, or "internal error" for anything else: a caller never sees an unexpected message. */
const asMcpyError = (err: unknown) => (err instanceof McpyError ? err : new McpyError(ErrorCode.Internal, "internal error"));

/** The /v1 routes; mounted behind the request pipeline (http/pipeline.ts), so the client is known. */
export const restRoutes = new Hono<AppEnv>();

// The per-key request limit, on every authenticated /v1 response.
restRoutes.use(Path.Api, async (c, next) => {
  await next();
  for (const [k, v] of Object.entries(rateLimitPolicyHeaders())) c.res.headers.set(k, v);
});

restRoutes.all(AdminRoute.Spending, adminOnly, async (c) => {
  const budget = c.env.BUDGET;
  if (!budget) return errorResponse(new McpyError(ErrorCode.NotFound, "spending caps are not configured (no BUDGET binding)"));
  const config = c.get("config");
  return json(await spendingReport(budget, clientNames(configuredClients(config)), config.DAILY_BUDGET_USD, config.CLIENT_DAILY_BUDGETS_USD));
});

restRoutes.all(AdminRoute.Cache, adminOnly, async (c) => {
  // Not `key`: that parameter carries the caller's API key.
  const key = c.req.query("cache_key");
  if (!key) return errorResponse(new McpyError(ErrorCode.InvalidInput, "cache_key is required: the full cache key, as mcpy.cache.key in a log shows it"));
  return json(await c.get("inspectCache")(key));
});

/** As the website's button: one of the calling admin's own keys gets a user of its own. Safe to ask again. */
restRoutes.post(AdminRoute.SplitKey, adminOnly, async (c) => {
  const config = c.get("config");
  const accounts = accountsFor(c.env, config);
  const caller = c.get("client");
  try {
    const owner = accounts && caller.person ? await personByClient(accounts.db, caller.name, config) : undefined;
    if (!accounts || !owner) throw new McpyError(ErrorCode.Forbidden, "only a signed-up admin's key can give its keys their own user");
    return json(await giveKeyOwnUser(accounts.db, c.env, owner, c.req.param("id"), config));
  } catch (err) {
    return errorResponse(asMcpyError(err));
  }
});

restRoutes.all(AdminRoute.Providers, adminOnly, (c) => {
  const providers = c.get("providers");
  return json({
    pages: providers.pages.map((p) => p.id),
    search: providers.search.map((p) => p.id),
    papers: providers.papers.map((p) => p.id),
    listings: providers.listings.map((p) => p.id),
    crypto: providers.crypto.map((p) => p.id),
    stocks: providers.stocks.map((p) => p.id),
    decisions: providers.decisions.map((p) => p.id),
    realEstateFr: providers.realEstateFr.map((p) => p.id),
    skipped: providers.skipped,
  });
});

for (const [path, route] of Object.entries(USAGE_ROUTES)) {
  restRoutes.all(path, async (c) => {
    const client = c.get("client");
    if (!mayUse(client, route.tool)) return noAccess(route.tool);
    const usage = c.get("usage");
    if (!usage) return errorResponse(new McpyError(ErrorCode.NotFound, "usage is not recorded (no USAGE binding)"));
    try {
      return json(await route.read(client, await readInput(c.req.raw, new URL(c.req.url), route.schema), usage));
    } catch (err) {
      return errorResponse(asMcpyError(err));
    }
  });
}

for (const [path, operation] of Object.entries(OPERATIONS)) {
  restRoutes.all(path, async (c) => {
    const client = c.get("client");
    if (!mayUse(client, operation.tool)) return noAccess(operation.tool);
    if (c.req.method !== "GET" && c.req.method !== "POST") {
      const err = new McpyError(ErrorCode.InvalidInput, "use GET or POST");
      return json(err.toJSON(), 405, { Allow: "GET, POST" });
    }
    // Read today's spend while the call runs: the budget headers never wait on it alone.
    const budget = callBudget(c);
    const spent = budget?.spentToday().catch(() => undefined);
    const budgetOf = async (costUsd: number) => {
      const before = await spent;
      return budget && before !== undefined ? budgetHeaders(budget.capUsd, before, costUsd) : {};
    };
    try {
      const input = await readInput(c.req.raw, new URL(c.req.url), operation.schema);
      // A batch of N counts N against the rate limit (the call itself was counted on
      // arrival); one too large is refused by the SDK, uncounted.
      const size = path === RestRoute.FetchBatch ? batchSize(input) : 0;
      const limiter = c.env.RATE_LIMITER;
      if (size > 1 && size <= FETCH_BATCH_MAX_REQUESTS && limiter && !(await chargeCalls(limiter, rateKey(client), size - 1))) {
        const refusal = rateLimited();
        return errorResponse(refusal.error, refusal.headers);
      }
      const result = await operation.run(c.get("api"), input);
      const { headers, costUsd } = resultHeaders(result);
      return json(result, 200, { ...headers, ...(await budgetOf(costUsd)) });
    } catch (err) {
      const error = asMcpyError(err);
      // Caps reset at midnight UTC: tell callers when retrying is worth it.
      const headers: Record<string, string> = error.code === ErrorCode.BudgetExceeded ? { "Retry-After": String(secondsUntilReset(new Date())) } : {};
      return errorResponse(error, { ...headers, ...(await budgetOf(0)) });
    }
  });
}

restRoutes.all(Path.Api, (c) => errorResponse(new McpyError(ErrorCode.NotFound, `unknown route ${c.req.path}`)));
