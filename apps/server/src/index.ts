// Worker entry point. Besides the default handler, only Durable Object
// classes may be exported from this module: workerd rejects other named exports.

import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { ErrorCode, LogLevel, McpyError, SpanName, SpanStatus, Transport } from "mcpy";
import { registerMcpyTools } from "mcpy/mcp";
import { Attr, parseTraceparent } from "mcpy/telemetry";
import { ANONYMOUS, extractKey, findClient, parseClients, stripUrlKey, type Client } from "./clients.js";
import { capFor, dailySpendLimit, spendingReport, spentToday } from "./budget.js";
import { ConfigError, loadEnv, type Env, type ServerEnv } from "./env.js";
import { nameMcpMediaTypes } from "./mcp-accept.js";
import { sdkFor } from "./mcpy.js";
import { chargeCalls, rateLimited } from "./rate-limit.js";
import { rateLimitPolicyHeaders } from "./call-headers.js";
import { alertHooks, pagerFor } from "./pager.js";
import { errorResponse, handleRest, json } from "./rest.js";
import { requestTelemetry, SERVICE_VERSION } from "./telemetry.js";
import { registerUsageTools, writeRows, type UsageDeps } from "./usage/api.js";
import { recordingApi } from "./usage/recorder.js";

export { ClientBudget } from "./budget.js";
export { UsageLog } from "./usage/log.js";

const Path = { Health: "/health", Mcp: "/mcp", ApiPrefix: "/v1/" } as const;

async function authenticate(request: Request, url: URL, env: Env): Promise<Client | undefined> {
  const config = loadEnv(env);
  if (config.ALLOW_ANONYMOUS) return ANONYMOUS;
  return findClient(parseClients(config.MCPY_CLIENTS), extractKey(request, url));
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === Path.Health) return json({ ok: true, name: "mcpy", version: SERVICE_VERSION });

    const isMcp = url.pathname === Path.Mcp;
    if (!isMcp && !url.pathname.startsWith(Path.ApiPrefix)) return errorResponse(new McpyError(ErrorCode.NotFound, "not found"));

    let config;
    try {
      config = loadEnv(env);
    } catch (err) {
      console.error(JSON.stringify({ level: LogLevel.Error, message: "configuration error", detail: err instanceof ConfigError ? err.issues : String(err) }));
      return errorResponse(new McpyError(ErrorCode.Internal, "server misconfigured"));
    }

    // Always our own id: a client-supplied header must not choose it. The
    // Cloudflare ray id is kept alongside for correlating with CF logs.
    const requestId = crypto.randomUUID();
    const ids = { "X-Request-Id": requestId };
    const ray = request.headers.get("cf-ray");
    const base = requestTelemetry(env, config).with({ [Attr.RequestId]: requestId, ...(ray ? { [Attr.CfRay]: ray } : {}) });
    const span = base.startSpan(
      SpanName.Request,
      { [Attr.HttpMethod]: request.method, [Attr.HttpRoute]: url.pathname, [Attr.Transport]: isMcp ? Transport.Mcp : Transport.Rest },
      parseTraceparent(request.headers.get("traceparent")),
    );
    // End the span and export telemetry when the body has been fully sent:
    // MCP replies stream, and the tool runs while the stream is read.
    const finish = (response: Response) =>
      afterBody(response, ctx, () => {
        span.setAttributes({ [Attr.HttpStatus]: response.status });
        span.end(response.status >= 500 ? SpanStatus.Error : SpanStatus.Ok);
        return base.flush();
      });

    try {
      // CORS preflight carries no credentials and runs nothing.
      if (isMcp && request.method === "OPTIONS") return finish(await mcpHandler(config)(request, env, ctx));

      const client = await authenticate(request, url, env);
      if (!client) {
        // Failed attempts are rate-limited per IP so keys cannot be guessed at speed.
        const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
        if (env.AUTH_LIMITER && !(await env.AUTH_LIMITER.limit({ key: `auth:${ip}` })).success) {
          return finish(errorResponse(new McpyError(ErrorCode.RateLimited, "too many failed authentications"), { ...ids, "Retry-After": "60" }));
        }
        return finish(errorResponse(new McpyError(ErrorCode.Unauthorized, "missing or invalid API key"), { ...ids, "WWW-Authenticate": 'Bearer realm="mcpy"' }));
      }
      span.setAttributes({ [Attr.ClientName]: client.name });
      const telemetry = base.with({ [Attr.ClientName]: client.name });

      if (env.RATE_LIMITER && !(await env.RATE_LIMITER.limit({ key: client.name })).success) {
        telemetry.log(LogLevel.Warn, "rate limited", {}, span.context);
        const refusal = rateLimited();
        return finish(errorResponse(refusal.error, { ...ids, ...refusal.headers }));
      }

      const { mcpy, providers } = sdkFor(env, config, telemetry);
      const cap = capFor(client.name, config.DAILY_BUDGET_USD, config.CLIENT_DAILY_BUDGETS_USD);
      if (cap !== undefined && !env.BUDGET) telemetry.log(LogLevel.Error, "spending cap set but no BUDGET binding: not enforced", {}, span.context);
      const alerts = alertHooks(pagerFor(env, config), client.name, cap, config.CAP_WARNING_PERCENT, telemetry);
      const context = {
        client: client.name,
        requestId,
        transport: isMcp ? Transport.Mcp : Transport.Rest,
        parent: span.context,
        defer: (work: Promise<unknown>) => ctx.waitUntil(work),
        spendLimit: cap !== undefined && env.BUDGET ? dailySpendLimit(env.BUDGET, client.name, cap, undefined, alerts.capWatch) : undefined,
        onQuota: alerts.onQuota,
      };
      // Every call goes to the usage log after the response; a failed write is logged, never seen by the caller.
      const usageLog = env.USAGE;
      const api = usageLog
        ? recordingApi(mcpy, context, (rows) =>
            ctx.waitUntil(writeRows(usageLog, rows).catch((err: unknown) => telemetry.log(LogLevel.Error, "usage log write failed", { [Attr.Reason]: err instanceof Error ? err.message : String(err) }, span.context))),
          )
        : mcpy.with(context);

      const usage: UsageDeps | undefined = usageLog
        ? {
            log: usageLog,
            budget: env.BUDGET,
            clients: parseClients(config.MCPY_CLIENTS).map((c) => c.name),
            capFor: (name) => capFor(name, config.DAILY_BUDGET_USD, config.CLIENT_DAILY_BUDGETS_USD),
            caps: { defaultCap: config.DAILY_BUDGET_USD, overrides: config.CLIENT_DAILY_BUDGETS_USD },
          }
        : undefined;
      if (!isMcp) {
        const budget = env.BUDGET;
        const spending = budget
          ? () => spendingReport(budget, parseClients(config.MCPY_CLIENTS).map((c) => c.name), config.DAILY_BUDGET_USD, config.CLIENT_DAILY_BUDGETS_USD)
          : undefined;
        const callBudget = cap !== undefined && budget ? { capUsd: cap, spentToday: () => spentToday(budget, client.name) } : undefined;
        const limiter = env.RATE_LIMITER;
        const charge = limiter ? (calls: number) => chargeCalls(limiter, client.name, calls) : undefined;
        const options = { admin: { providers, spending, cache: (key: string) => mcpy.inspectCache(key) }, usage, budget: callBudget, chargeCalls: charge };
        return finish(withHeaders(await handleRest(request, url, api, client, options), { ...ids, ...rateLimitPolicyHeaders() }));
      }
      return finish(withHeaders(await mcpHandler(config, api, usage && { client, deps: usage })(nameMcpMediaTypes(stripUrlKey(request, url)), env, ctx), ids));
    } catch (err) {
      span.recordError(err);
      base.log(LogLevel.Error, "unhandled error", { [Attr.Reason]: err instanceof Error ? err.message : String(err) }, span.context);
      return finish(errorResponse(new McpyError(ErrorCode.Internal, "internal error"), ids));
    }
  },
} satisfies ExportedHandler<Env>;

function mcpHandler(config: ServerEnv, api?: Parameters<typeof registerMcpyTools>[1], usage?: { client: Client; deps: UsageDeps }) {
  return createMcpHandler(
    () => {
      const server = new McpServer({ name: "mcpy", version: SERVICE_VERSION });
      if (api) registerMcpyTools(server, api);
      if (usage) registerUsageTools(server, usage.client, usage.deps);
      return server;
    },
    {
      route: Path.Mcp,
      allowedHostnames: config.ALLOWED_HOSTNAMES.length ? config.ALLOWED_HOSTNAMES : undefined,
      allowedOriginHostnames: config.ALLOWED_ORIGIN_HOSTNAMES.length ? config.ALLOWED_ORIGIN_HOSTNAMES : undefined,
    },
  );
}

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
