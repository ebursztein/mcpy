/**
 * What the Hono app carries per request. The pipeline (pipeline.ts) fills
 * these in order: config, then the request's telemetry and ids, then the
 * client, then the SDK it calls. Routes read them; none re-derives them.
 */

import type { Context } from "hono";
import type { Mcpy, McpyApi, Transport } from "mcpy";
import type { Telemetry } from "mcpy/telemetry";
import type { Accounts } from "../accounts/accounts.js";
import type { Person } from "../accounts/people.js";
import type { Client } from "../clients.js";
import type { Env, ServerEnv } from "../env.js";
import type { ProviderSetup } from "../providers.js";
import type { UsageDeps } from "../usage/api.js";

export type RequestSpan = ReturnType<Telemetry["startSpan"]>;

export interface AppVariables {
  config: ServerEnv;
  /** Response headers every traced response carries (X-Request-Id). */
  ids: Record<string, string>;
  transport: Transport;
  /** The request's telemetry, without the client (set before authentication). */
  base: Telemetry;
  span: RequestSpan;
  client: Client;
  /** The request's telemetry with the client. */
  telemetry: Telemetry;
  /** The SDK as this client calls it: its usage recorded, its cap enforced. */
  api: McpyApi;
  providers: ProviderSetup;
  /** One cache entry by its full key (admin). */
  inspectCache: Mcpy["inspectCache"];
  /** The client's daily cap in USD; undefined: none. */
  cap?: number;
  /** The budget that cap is counted in: the client's, or its key's own. */
  budgetName: string;
  /** Undefined without the USAGE binding. */
  usage?: UsageDeps;
  /** The website's routes only (site/context.ts): the accounts, and who is signed in. */
  accounts: Accounts;
  person: Person;
}

export type AppEnv = { Bindings: Env; Variables: AppVariables };

export const Path = { Health: "/health", Mcp: "/mcp", Api: "/v1/*", ApiRoot: "/v1" } as const;

/**
 * The Worker's ExecutionContext for this request. Hono types executionCtx as
 * its own subset (no tracing, abort); at runtime it is the object the Worker
 * runtime passed to fetch, which handlers like createMcpHandler expect whole.
 */
export const workerCtx = (c: Context<AppEnv>): ExecutionContext => c.executionCtx as unknown as ExecutionContext;
