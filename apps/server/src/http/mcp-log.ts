/**
 * One structured line per MCP request: what was asked (method, tool), by what
 * program (User-Agent) and key, how it was answered (HTTP status), and for
 * tools/list a fingerprint of the list sent. Clients keep tool lists for days
 * and fail answers against them on their side (ChatGPT's "The tool failed
 * internally", 2026-12-08); the fingerprint says which list a client last saw.
 */

import { LogLevel } from "mcpy";
import { Attr } from "mcpy/telemetry";
import { z } from "zod";
import type { AppEnv } from "./context.js";
import type { Context } from "hono";

export const RequestAttr = {
  McpMethod: "mcp.method",
  McpTool: "mcp.tool",
  ToolsFingerprint: "mcp.tools.fingerprint",
  UserAgent: "user_agent.original",
  KeyLabel: "mcpy.key_label",
} as const;

const TOOLS_LIST = "tools/list";
const MessageSchema = z.object({ method: z.string().max(100), params: z.object({ name: z.string().max(100).optional() }).loose().optional() }).loose();
const ToolsListSchema = z.object({ result: z.object({ tools: z.array(z.unknown()) }) }).loose();

type Asked = { method: string; tool?: string };

/** The JSON-RPC messages a request carries (one, or a batch); nothing when it is not JSON-RPC. */
export async function askedOf(request: { method: string; json(): Promise<unknown> }): Promise<Asked[]> {
  if (request.method !== "POST") return [];
  const body: unknown = await request.json().catch(() => undefined);
  return (Array.isArray(body) ? body : [body]).flatMap((m) => {
    const parsed = MessageSchema.safeParse(m);
    return parsed.success ? [{ method: parsed.data.method, ...(parsed.data.params?.name ? { tool: parsed.data.params.name } : {}) }] : [];
  });
}

/** The first 16 hex digits of SHA-256 over the tools a tools/list answer sent (as JSON or one SSE event). */
async function fingerprint(response: Response): Promise<string | undefined> {
  const text = await response.text();
  const payload = (response.headers.get("Content-Type") ?? "").includes("text/event-stream")
    ? text.split("\n").find((line) => line.startsWith("data:"))?.slice(5)
    : text;
  const parsed = ToolsListSchema.safeParse(JSON.parse(payload ?? "null"));
  if (!parsed.success) return undefined;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(parsed.data.result.tools)));
  return [...new Uint8Array(digest).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The calling program, as logged: its User-Agent, capped. */
export const userAgentOf = (c: Context<AppEnv>) => (c.req.header("User-Agent") ?? "").slice(0, 200);

/** Logs `asked` and how `response` answered; reads the body (a copy) only for tools/list. */
export async function logMcpRequest(c: Context<AppEnv>, asked: Asked[], response: Response): Promise<void> {
  const label = c.get("client").label;
  const tools = asked.some((a) => a.method === TOOLS_LIST) ? await fingerprint(response.clone()).catch(() => undefined) : undefined;
  for (const a of asked.length ? asked : [{ method: "none" }]) {
    c.get("telemetry").log(
      LogLevel.Info,
      "mcp request",
      {
        [RequestAttr.McpMethod]: a.method,
        ...("tool" in a && a.tool ? { [RequestAttr.McpTool]: a.tool } : {}),
        [RequestAttr.UserAgent]: userAgentOf(c),
        ...(label ? { [RequestAttr.KeyLabel]: label } : {}),
        [Attr.HttpStatus]: response.status,
        ...(a.method === TOOLS_LIST && tools ? { [RequestAttr.ToolsFingerprint]: tools } : {}),
      },
      c.get("span").context,
    );
  }
}
