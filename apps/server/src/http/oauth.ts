/**
 * How an MCP client finds where to sign in (RFC 9728 and RFC 8414): the 401's
 * challenge names this server's metadata, which names the sign-in routes.
 * Only on the website's own host: a token is for that address's /mcp.
 */

import type { Context, Handler } from "hono";
import { ErrorCode, McpyError } from "mcpy";
import { accountsFor } from "../accounts/accounts.js";
import { MCP_SCOPE, mcpResource, SCOPES } from "../accounts/config.js";
import { errorResponse, json } from "../rest.js";
import { Path, type AppEnv } from "./context.js";

/** Metadata is public, and browser-based MCP clients read it from their own origin. */
const PUBLIC = { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" };

const accountsHere = (c: Context<AppEnv>) => {
  const accounts = accountsFor(c.env, c.get("config"));
  return accounts && new URL(c.req.url).host === new URL(accounts.config.siteUrl).host ? accounts : undefined;
};

export function signInChallenge(c: Context<AppEnv>): string {
  const accounts = c.req.path === Path.Mcp ? accountsHere(c) : undefined;
  if (!accounts) return 'Bearer realm="mcpy"';
  return `Bearer realm="mcpy", resource_metadata="${accounts.config.siteUrl}/.well-known/oauth-protected-resource${Path.Mcp}", scope="${MCP_SCOPE}"`;
}

export const protectedResource: Handler<AppEnv> = async (c) => {
  const accounts = accountsHere(c);
  if (!accounts) return errorResponse(new McpyError(ErrorCode.NotFound, "not found"));
  const { issuer } = await (await accounts.auth()).api.getOAuthServerConfig();
  return json({ resource: mcpResource(accounts.config.siteUrl), authorization_servers: [issuer], scopes_supported: SCOPES, bearer_methods_supported: ["header"], resource_name: "Omni Toolkit" }, 200, PUBLIC);
};

export const authorizationServer: Handler<AppEnv> = async (c) => {
  const accounts = accountsHere(c);
  if (!accounts) return errorResponse(new McpyError(ErrorCode.NotFound, "not found"));
  return json(await (await accounts.auth()).api.getOAuthServerConfig(), 200, PUBLIC);
};
