/** The MCP endpoint; a session lists only its client's tools. */

import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import type { Handler } from "hono";
import { registerMcpyTools } from "mcpy/mcp";
import { sdkTools, stripUrlKey, type Client } from "../clients.js";
import type { ServerEnv } from "../env.js";
import { nameMcpMediaTypes } from "../mcp-accept.js";
import { SERVICE_VERSION } from "../telemetry.js";
import { registerUsageTools, type UsageDeps } from "../usage/api.js";
import { askedOf, logMcpRequest } from "./mcp-log.js";
import { Path, workerCtx, type AppEnv } from "./context.js";

export function mcpHandler(config: ServerEnv, session?: { api: Parameters<typeof registerMcpyTools>[1]; client: Client; usage?: UsageDeps }) {
  return createMcpHandler(
    () => {
      // listChanged stays false: the handler is stateless (no session, no stream), so a
      // "tools changed" notice has nowhere to go. Clients refetch tools/list on connect;
      // ChatGPT and Claude desktop only when someone refreshes the connector.
      const server = new McpServer({ name: "mcpy", version: SERVICE_VERSION }, { capabilities: { tools: { listChanged: false } } });
      if (session) {
        registerMcpyTools(server, session.api, { tools: sdkTools(session.client) });
        if (session.usage) registerUsageTools(server, session.client, session.usage);
      }
      return server;
    },
    {
      route: Path.Mcp,
      allowedHostnames: config.ALLOWED_HOSTNAMES.length ? config.ALLOWED_HOSTNAMES : undefined,
      allowedOriginHostnames: config.ALLOWED_ORIGIN_HOSTNAMES.length ? config.ALLOWED_ORIGIN_HOSTNAMES : undefined,
    },
  );
}

/** The key never travels past this point: a ?key= is stripped before the MCP handler sees the URL. */
export const mcpRoute: Handler<AppEnv> = async (c) => {
  const session = { api: c.get("api"), client: c.get("client"), usage: c.get("usage") };
  const request = nameMcpMediaTypes(stripUrlKey(c.req.raw, new URL(c.req.url)));
  const asked = await askedOf(request.clone());
  const response = await mcpHandler(c.get("config"), session)(request, c.env, workerCtx(c));
  await logMcpRequest(c, asked, response);
  return response;
};
