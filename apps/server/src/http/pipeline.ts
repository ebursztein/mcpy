/**
 * The middleware every /mcp and /v1 request goes through, in order:
 *
 *   configured  -> the validated config (a bad config answers 500, logged)
 *   traced      -> request id, span and telemetry; ends the span once the body is sent
 *   preflight   -> an MCP CORS preflight runs nothing and needs no key
 *   authenticated -> the client owning the key (401, rate-limited per IP on failure)
 *   limited     -> the client's rate limit (429)
 *   withSdk     -> the SDK as this client calls it: usage recorded, cap enforced
 */

import { ErrorCode, LogLevel, McpyError, SpanName, SpanStatus, Transport } from "mcpy";
import { Attr, parseTraceparent } from "mcpy/telemetry";
import type { Context, MiddlewareHandler } from "hono";
import { capFor, dailySpendLimit } from "../budget.js";
import { accountsFor } from "../accounts/accounts.js";
import { resolvePerson, Standing, type Resolved } from "../accounts/resolve.js";
import { ANONYMOUS, clientNames, configuredClients, extractKey, findClient, withinRole, type Client } from "../clients.js";
import { ConfigError, loadEnv } from "../env.js";
import { sdkFor } from "../mcpy.js";
import { alertHooks, pagerFor } from "../pager.js";
import { rateLimited } from "../rate-limit.js";
import { errorResponse } from "../rest.js";
import { requestTelemetry } from "../telemetry.js";
import { writeRows, type UsageDeps } from "../usage/api.js";
import { callingApp, recordingApi } from "../usage/recorder.js";
import { Path, workerCtx, type AppEnv } from "./context.js";
import { mcpHandler } from "./mcp.js";
import { RequestAttr, userAgentOf } from "./mcp-log.js";
import { alertNewcomer } from "./owner-alerts.js";
import { isPerson, personBudget, rateKey } from "./person-limits.js";
import { signInChallenge } from "./oauth.js";
import { usageCaps } from "./usage-caps.js";

type Middleware = MiddlewareHandler<AppEnv>;

export const configured: Middleware = async (c, next) => {
  try {
    c.set("config", loadEnv(c.env));
  } catch (err) {
    console.error(JSON.stringify({ level: LogLevel.Error, message: "configuration error", detail: err instanceof ConfigError ? err.issues : String(err) }));
    return errorResponse(new McpyError(ErrorCode.Internal, "server misconfigured"));
  }
  await next();
};

export const traced: Middleware = async (c, next) => {
  const request = c.req.raw;
  const transport = c.req.path === Path.Mcp ? Transport.Mcp : Transport.Rest;
  // Always our own id: a client-supplied header must not choose it. The
  // Cloudflare ray id is kept alongside for correlating with CF logs.
  const requestId = crypto.randomUUID();
  const ray = request.headers.get("cf-ray");
  const base = requestTelemetry(c.env, c.get("config")).with({ [Attr.RequestId]: requestId, ...(ray ? { [Attr.CfRay]: ray } : {}) });
  const span = base.startSpan(
    SpanName.Request,
    { [Attr.HttpMethod]: request.method, [Attr.HttpRoute]: c.req.path, [Attr.Transport]: transport },
    parseTraceparent(request.headers.get("traceparent")),
  );
  c.set("ids", { "X-Request-Id": requestId });
  c.set("transport", transport);
  c.set("base", base);
  c.set("span", span);
  try {
    await next();
  } catch (thrown) {
    // Hono hands only Error instances to onError; anything else thrown lands here.
    c.res = unhandled(thrown instanceof Error ? thrown : new Error(String(thrown)), c);
  }
  const response = withHeaders(c.res, c.get("ids"));
  // End the span and export telemetry when the body has been fully sent:
  // MCP replies stream, and the tool runs while the stream is read.
  c.res = afterBody(response, workerCtx(c), () => {
    span.setAttributes({ [Attr.HttpStatus]: response.status });
    span.end(response.status >= 500 ? SpanStatus.Error : SpanStatus.Ok);
    return base.flush();
  });
};

/** Hono's onError for traced requests: the span records the error, the caller sees only "internal error". */
export function unhandled(err: Error, c: Context<AppEnv>): Response {
  c.get("span")?.recordError(err);
  c.get("base")?.log(LogLevel.Error, "unhandled error", { [Attr.Reason]: err.message }, c.get("span")?.context);
  return errorResponse(new McpyError(ErrorCode.Internal, "internal error"));
}

/** A CORS preflight carries no credentials and runs nothing. */
export const preflight: Middleware = async (c, next) => {
  if (c.req.method === "OPTIONS") return mcpHandler(c.get("config"))(c.req.raw, c.env, workerCtx(c));
  await next();
};

/** Whoever the request's credential belongs to; a Response when they may not go on. */
async function clientOf(c: Context<AppEnv>): Promise<Client | Response | undefined> {
  const config = c.get("config");
  if (config.ALLOW_ANONYMOUS) return withinRole(ANONYMOUS, config.ADMIN_TOOLS);
  const key = extractKey(c.req.raw, new URL(c.req.url));
  const warn = (message: string) => (err: unknown) => c.get("base").log(LogLevel.Warn, message, { [Attr.Reason]: err instanceof Error ? err.message : String(err) }, c.get("span").context);
  const accounts = accountsFor(c.env, config);
  let found: Resolved | undefined;
  try {
    // The accounts first: a key moved there from MCPY_CLIENTS is the account's, whatever MCPY_CLIENTS still says.
    found = accounts && (await resolvePerson(accounts, config, key, c.req.path === Path.Mcp));
  } catch (err) {
    // The database is down: the server's own keys still work.
    warn("accounts unavailable")(err);
    const configured = await findClient(configuredClients(config), key);
    if (configured) return configured;
    throw err;
  }
  if (!found) return findClient(configuredClients(config), key);
  workerCtx(c).waitUntil(found.after().catch(warn("account bookkeeping failed")));
  if (found.newcomer) alertNewcomer(c, found.newcomer);
  if (found.standing === Standing.Waiting) return errorResponse(new McpyError(ErrorCode.Forbidden, `your account is waiting for approval: ${accounts!.config.siteUrl}`));
  return found.standing === Standing.Good ? found.client : undefined;
}

export const authenticated: Middleware = async (c, next) => {
  const client = await clientOf(c);
  const refused = (reason: string) =>
    c.get("base").log(LogLevel.Warn, "request refused", { [Attr.Reason]: reason, [Attr.UrlPath]: c.req.path, [RequestAttr.UserAgent]: userAgentOf(c) }, c.get("span").context);
  if (client instanceof Response) {
    refused(client.status === 403 ? "waiting_approval" : `http_${client.status}`);
    return client;
  }
  if (!client) {
    refused("unauthorized");
    // Failed attempts are rate-limited per IP so keys cannot be guessed at speed.
    const ip = c.req.header("cf-connecting-ip") ?? "unknown";
    if (c.env.AUTH_LIMITER && !(await c.env.AUTH_LIMITER.limit({ key: `auth:${ip}` })).success) {
      return errorResponse(new McpyError(ErrorCode.RateLimited, "too many failed authentications"), { "Retry-After": "60" });
    }
    return errorResponse(new McpyError(ErrorCode.Unauthorized, "missing or invalid API key"), { "WWW-Authenticate": signInChallenge(c) });
  }
  c.get("span").setAttributes({ [Attr.ClientName]: client.name });
  c.set("client", client);
  c.set("telemetry", c.get("base").with({ [Attr.ClientName]: client.name }));
  await next();
};

export const limited: Middleware = async (c, next) => {
  const client = c.get("client");
  if (c.env.RATE_LIMITER && !(await c.env.RATE_LIMITER.limit({ key: rateKey(client) })).success) {
    c.get("telemetry").log(LogLevel.Warn, "rate limited", {}, c.get("span").context);
    const refusal = rateLimited();
    return errorResponse(refusal.error, refusal.headers);
  }
  await next();
};

export const withSdk: Middleware = async (c, next) => {
  const { env } = c;
  const ctx = workerCtx(c);
  const config = c.get("config");
  const client = c.get("client");
  const telemetry = c.get("telemetry");
  const span = c.get("span");
  const { mcpy, providers } = sdkFor(env, config, telemetry);
  const person = isPerson(client) ? personBudget(c, client) : undefined;
  const cap = person ? person.capUsd : capFor(client.name, config.DAILY_BUDGET_USD, config.CLIENT_DAILY_BUDGETS_USD);
  if (cap !== undefined && !env.BUDGET) telemetry.log(LogLevel.Error, "spending cap set but no BUDGET binding: not enforced", {}, span.context);
  const alerts = alertHooks(pagerFor(env, config), client.person?.app ?? (client.person?.ownsServer && client.label ? client.label : client.name), cap, config.CAP_WARNING_PERCENT, telemetry);
  const context = {
    client: client.name,
    requestId: c.get("ids")["X-Request-Id"]!,
    transport: c.get("transport"),
    parent: span.context,
    defer: (work: Promise<unknown>) => ctx.waitUntil(work),
    spendLimit: person ? person.spendLimit : cap !== undefined && env.BUDGET ? dailySpendLimit(env.BUDGET, client.name, cap, undefined, alerts.capWatch) : undefined,
    onQuota: alerts.onQuota,
  };
  // Every call goes to the usage log after the response; a failed write is logged, never seen by the caller.
  const usageLog = env.USAGE;
  c.set(
    "api",
    usageLog
      ? recordingApi(mcpy, { ...context, keyLabel: client.label, app: callingApp(c.req.header("User-Agent")), ...(person && env.BUDGET && !client.person?.ownsServer ? { callFeeUsd: config.PERSON_CALL_FEE_USD } : {}) }, (rows) =>
          ctx.waitUntil(writeRows(usageLog, rows).catch((err: unknown) => telemetry.log(LogLevel.Error, "usage log write failed", { [Attr.Reason]: err instanceof Error ? err.message : String(err) }, span.context))),
        )
      : mcpy.with(context),
  );
  c.set("providers", providers);
  c.set("inspectCache", (key) => mcpy.inspectCache(key));
  c.set("cap", cap);
  c.set("budgetName", person?.budget ?? client.name);
  const usage: UsageDeps | undefined = usageLog
    ? {
        log: usageLog,
        budget: env.BUDGET,
        clients: clientNames(configuredClients(config)),
        capFor: usageCaps(c),
        caps: { defaultCap: config.DAILY_BUDGET_USD, overrides: config.CLIENT_DAILY_BUDGETS_USD },
      }
    : undefined;
  c.set("usage", usage);
  await next();
};

/** Pass the body through and run `done` once it has been fully sent (or the client went away). */
function afterBody(response: Response, ctx: ExecutionContext, done: () => Promise<void>): Response {
  if (!response.body) {
    ctx.waitUntil(done());
    return response;
  }
  const { readable, writable } = new TransformStream();
  ctx.waitUntil(response.body.pipeTo(writable).catch(() => undefined).then(done));
  return new Response(readable, response);
}

function withHeaders(response: Response, headers: Record<string, string>): Response {
  const out = new Response(response.body, response);
  for (const [k, v] of Object.entries(headers)) out.headers.set(k, v);
  return out;
}
