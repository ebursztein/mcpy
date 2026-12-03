// 2026-12-03: ChatGPT kept a tool list from before max_products was removed and
// every shopping search failed. Two server-side parts of that:
// - initialize advertised tools.listChanged, a notice this stateless handler can
//   never send (no session, no stream), so clients were promised a refresh that
//   could not come;
// - the usage log named the key but not the program calling, so nobody could see
//   which client was the stale one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsageTool } from "../../src/usage/api.js";
import { callingApp } from "../../src/usage/recorder.js";
import { UsageLogResultSchema } from "../../src/usage/schema.js";
import { ARTICLE_HOST, articleUrl, budgetNamespace, INITIALIZE, makeEnv, rpc, stubNetwork, usageNamespace } from "../unit/harness.js";

beforeEach(() => {
  stubNetwork();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("stale tool lists", () => {
  it("does not promise tools/list_changed notices", async () => {
    const { message } = await rpc("initialize", INITIALIZE);
    const capabilities = (message.result as { capabilities: { tools?: { listChanged?: boolean } } }).capabilities;
    expect(capabilities.tools).toBeDefined();
    expect(capabilities.tools?.listChanged).not.toBe(true);
  });

  it("logs the calling program from its User-Agent", async () => {
    const env = makeEnv({ BUDGET: budgetNamespace(), USAGE: usageNamespace() });
    const headers = { "User-Agent": "openai-mcp/1.0.0" };
    await rpc("tools/call", { name: "web_fetch", arguments: { url: articleUrl("app") } }, { env, headers });
    const { message } = await rpc("tools/call", { name: UsageTool.Log, arguments: { domain: ARTICLE_HOST } }, { env });
    const calls = UsageLogResultSchema.parse((message.result as { structuredContent: unknown }).structuredContent).calls;
    expect(calls[0]).toMatchObject({ tool: "fetch", app: "openai-mcp/1.0.0" });
  });

  it("keeps the program name printable and short", () => {
    expect(callingApp(undefined)).toBeUndefined();
    expect(callingApp("  ")).toBeUndefined();
    expect(callingApp("PostmanRuntime/7.43.0\n\u0000")).toBe("PostmanRuntime/7.43.0");
    expect(callingApp("x".repeat(500))).toHaveLength(100);
  });
});
