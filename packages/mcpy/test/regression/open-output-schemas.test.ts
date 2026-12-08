// 2026-12-08, ChatGPT: crypto_market and crypto_coin answered "The tool failed
// internally" while the server logged every call ok. The hashprice fix had
// added an output field (unavailable), and the output schemas ChatGPT had kept
// from its last tool list said additionalProperties: false, so it refused the
// answer. MCP clients keep tool lists for days: an output schema must let
// fields be added, or every new field breaks every client until it refreshes.
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { registerMcpyTools } from "mcpy/mcp";
import { testMcpy } from "../helpers.js";

/** Every JSON path in `schema` where an object forbids properties it does not list. */
function closedObjects(schema: unknown, path = "$"): string[] {
  if (!schema || typeof schema !== "object") return [];
  const here = (schema as Record<string, unknown>)["additionalProperties"] === false ? [path] : [];
  return [...here, ...Object.entries(schema).flatMap(([k, v]) => closedObjects(v, `${path}.${k}`))];
}

describe("output schemas", () => {
  it("never forbid a field they do not list, so a client with an older tool list accepts a newer answer", async () => {
    const server = new McpServer({ name: "mcpy-test", version: "0.0.0" });
    registerMcpyTools(server, testMcpy({}).mcpy);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "0.0.0" });
    await server.connect(serverSide);
    await client.connect(clientSide);
    try {
      const { tools } = await client.listTools();
      const closed = tools.flatMap((t) => closedObjects(t.outputSchema).map((p) => `${t.name} ${p}`));
      expect(tools.filter((t) => t.outputSchema).length).toBeGreaterThan(10);
      expect(closed).toEqual([]);
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });
});
