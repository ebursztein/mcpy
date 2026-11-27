/**
 * 2026-11-26: inputs dropped unknown parameters silently (zod strips them),
 * and over MCP the MCP server validated before mcpy, so it stripped card
 * parts sent to shopping_search and answered bad calls itself, out of the
 * usage log. Inputs are now strict and validated by mcpy on every transport.
 * Never delete these.
 */

import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { ErrorBodySchema, ErrorCode, ToolName, UNSUPPORTED_PARAMETER, type McpyApi } from "mcpy";
import { registerMcpyTools } from "mcpy/mcp";
import { testMcpy } from "../helpers.js";

describe("a parameter the tool does not take", () => {
  it("is refused by name, not dropped", async () => {
    const { mcpy } = testMcpy({ pages: [] });
    const err = await mcpy.search({ query: "rust", junk: 1, colour: "red" } as never).catch((e: Error) => e);
    expect(err).toMatchObject({ code: ErrorCode.InvalidInput, message: UNSUPPORTED_PARAMETER, details: ["junk: unsupported parameter; colour: unsupported parameter"] });
  });

  it("points shopping_cards callers sending condition to card_condition", async () => {
    const { mcpy } = testMcpy({ pages: [] });
    const err = await mcpy.shoppingCards({ marketplaces: ["cardmarket"], query: "lotus", condition: ["used"] } as never).catch((e: Error) => e);
    expect(JSON.stringify((err as { details?: string[] }).details)).toMatch(/condition: unsupported here, use card_condition/);
  });

  it("is reported alongside the other problems", async () => {
    const { mcpy } = testMcpy({ pages: [] });
    const err = await mcpy.search({ query: "", junk: 1 } as never).catch((e: Error) => e);
    expect(err).toMatchObject({ message: "invalid input" });
    expect((err as unknown as { details: string[] }).details).toEqual(expect.arrayContaining(["junk: unsupported parameter", expect.stringMatching(/^query: /)]));
  });
});

describe("over MCP", () => {
  async function connect(api: McpyApi) {
    const server = new McpServer({ name: "t", version: "0" });
    registerMcpyTools(server, api);
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "c", version: "0" });
    await server.connect(b);
    await client.connect(a);
    return client;
  }
  const errorOf = (out: { content: unknown }) => ErrorBodySchema.parse(JSON.parse((out.content as { text: string }[])[0]!.text)).error;

  it("refuses card parts on shopping_search instead of stripping them", async () => {
    const client = await connect(testMcpy({ pages: [] }).mcpy);
    const out = await client.callTool({ name: ToolName.Shopping, arguments: { marketplaces: ["cardmarket"], query: "lotus", game: "mtg" } });
    expect(out.isError).toBe(true);
    expect(errorOf(out)).toMatchObject({ code: ErrorCode.InvalidInput, details: ["game: unsupported here, use shopping_cards"] });
  });

  it("hands bad input to mcpy (which logs the call) rather than answering it in the MCP server", async () => {
    const seen: unknown[] = [];
    const { mcpy } = testMcpy({ pages: [] });
    const api = { ...mcpy, search: (input: unknown) => (seen.push(input), mcpy.search(input as never)) } as unknown as McpyApi;
    const out = await (await connect(api)).callTool({ name: ToolName.Search, arguments: { query: "rust", max_results: "lots" } });
    expect(seen).toEqual([{ query: "rust", max_results: "lots" }]);
    expect(errorOf(out)).toMatchObject({ code: ErrorCode.InvalidInput, details: [expect.stringMatching(/^max_results: /)] });
  });

  it("advertises that no other parameter is accepted", async () => {
    const { tools } = await (await connect(testMcpy({ pages: [] }).mcpy)).listTools();
    for (const tool of tools) expect(tool.inputSchema, tool.name).toMatchObject({ type: "object", additionalProperties: false });
  });
});
