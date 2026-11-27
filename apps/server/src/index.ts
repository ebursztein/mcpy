// Worker entry point: assembly only. Besides the default handler, only
// Durable Object classes may be exported from this module: workerd rejects
// other named exports. The request pipeline is http/pipeline.ts; the /v1
// routes are rest.ts; the MCP endpoint is http/mcp.ts.

import { Hono } from "hono";
import { ErrorCode, McpyError } from "mcpy";
import { Path, type AppEnv } from "./http/context.js";
import { mcpRoute } from "./http/mcp.js";
import { authenticated, configured, limited, preflight, traced, unhandled, withSdk } from "./http/pipeline.js";
import { errorResponse, json, restRoutes } from "./rest.js";
import { SERVICE_VERSION } from "./telemetry.js";
import type { Env } from "./env.js";

export { ClientBudget } from "./budget.js";
export { UsageLog } from "./usage/log.js";

const app = new Hono<AppEnv>();

app.get(Path.Health, () => json({ ok: true, name: "mcpy", version: SERVICE_VERSION }));

app.use(Path.Mcp, configured, traced, preflight, authenticated, limited, withSdk);
app.all(Path.Mcp, mcpRoute);

app.use(Path.Api, configured, traced, authenticated, limited, withSdk);
app.route("/", restRoutes);

app.notFound(() => errorResponse(new McpyError(ErrorCode.NotFound, "not found")));
app.onError(unhandled);

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
