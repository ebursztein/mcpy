// 2026-11-30: a plain Postman or curl POST to /mcp sends `Accept: */*` and got
// 406, although `*/*` accepts both media types the MCP transport may answer with.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { call, INITIALIZE, stubNetwork } from "../unit/harness.js";

beforeEach(() => {
  stubNetwork();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const initialize = (accept?: string) =>
  call("/mcp", {
    headers: accept === undefined ? {} : { Accept: accept },
    body: { jsonrpc: "2.0", id: 1, method: "initialize", params: INITIALIZE },
  });

describe("Accept on /mcp", () => {
  it.each([
    ["*/*", "*/*"],
    ["a weighted wildcard", "application/json, */*;q=0.8"],
    ["no Accept header", undefined],
    ["both media types", "application/json, text/event-stream"],
  ])("answers a client sending %s", async (_label, accept) => {
    const response = await initialize(accept);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('"serverInfo"');
  });

  it.each([
    ["only HTML", "text/html"],
    ["only JSON", "application/json"],
    ["a refused wildcard", "text/html, */*;q=0"],
  ])("still answers 406 to a client accepting %s", async (_label, accept) => {
    const response = await initialize(accept);
    expect(response.status).toBe(406);
  });

  it("still needs a key", async () => {
    const response = await call("/mcp", { key: null, headers: { Accept: "*/*" }, body: { jsonrpc: "2.0", id: 1, method: "initialize", params: INITIALIZE } });
    expect(response.status).toBe(401);
  });
});
