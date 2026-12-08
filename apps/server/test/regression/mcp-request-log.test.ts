// 2026-12-08: ChatGPT answered "The tool failed internally" for crypto calls our
// usage log recorded as ok. The log could not say when ChatGPT last fetched the
// tool list, nor which list it had, nor record a refused key. Every MCP request
// now writes one structured line: method, tool, calling program, key label, the
// HTTP status, and for tools/list a fingerprint of the list it was sent.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { budgetNamespace, makeEnv, rpc, stubNetwork, usageNamespace } from "../unit/harness.js";

type Line = Record<string, unknown> & { message?: string };
let logged: ReturnType<typeof vi.spyOn>;
const lines = (): Line[] =>
  logged.mock.calls.flatMap((args: unknown[]) => {
    try {
      return [JSON.parse(String(args[0])) as Line];
    } catch {
      return [];
    }
  });
const mcpLines = () => lines().filter((l) => l.message === "mcp request");
const attr = (l: Line | undefined, key: string) => (l?.["attributes"] as Record<string, unknown> | undefined)?.[key] ?? l?.[key];

beforeEach(() => {
  stubNetwork();
  logged = vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("MCP request log", () => {
  it("logs tools/list with the calling program and a fingerprint that is stable for the same list", async () => {
    const env = makeEnv({ BUDGET: budgetNamespace(), USAGE: usageNamespace() });
    const headers = { "User-Agent": "openai-mcp/1.0.0" };
    await rpc("tools/list", {}, { env, headers });
    await rpc("tools/list", {}, { env, headers });
    const [first, second] = mcpLines();
    expect(attr(first, "mcp.method")).toBe("tools/list");
    expect(attr(first, "user_agent.original")).toBe("openai-mcp/1.0.0");
    expect(attr(first, "http.response.status_code")).toBe(200);
    expect(String(attr(first, "mcp.tools.fingerprint"))).toMatch(/^[0-9a-f]{16}$/);
    expect(attr(second, "mcp.tools.fingerprint")).toBe(attr(first, "mcp.tools.fingerprint"));
  });

  it("logs tools/call with the tool's name", async () => {
    await rpc("tools/call", { name: "usage", arguments: {} }, { env: makeEnv({ BUDGET: budgetNamespace(), USAGE: usageNamespace() }) });
    expect(mcpLines().map((l) => [attr(l, "mcp.method"), attr(l, "mcp.tool")])).toEqual([["tools/call", "usage"]]);
  });

  it("logs a refused key, without the key", async () => {
    const { response } = await rpc("tools/list", {}, { key: "not-a-real-key-123", headers: { "User-Agent": "openai-mcp/1.0.0" } });
    expect(response.status).toBe(401);
    const refused = lines().filter((l) => l.message === "request refused");
    expect(refused).toHaveLength(1);
    expect(attr(refused[0], "mcpy.reason")).toBe("unauthorized");
    expect(attr(refused[0], "user_agent.original")).toBe("openai-mcp/1.0.0");
    expect(JSON.stringify(lines())).not.toContain("not-a-real-key-123");
  });
});
