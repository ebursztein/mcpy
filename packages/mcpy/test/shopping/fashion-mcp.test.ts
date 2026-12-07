/** The shopping tools over a real MCP server: a list of tools, and shopping_item's photos as image content. */

import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { ToolName, type McpyApi, type ShoppingItemResult } from "mcpy";
import { registerMcpyTools } from "mcpy/mcp";
import { testMcpy } from "../helpers.js";

async function connect(api: McpyApi, tools?: ToolName[]) {
  const server = new McpServer({ name: "t", version: "0" });
  registerMcpyTools(server, api, { tools });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "c", version: "0" });
  await server.connect(b);
  await client.connect(a);
  return client;
}

const ITEM: ShoppingItemResult = {
  marketplace: "poshmark",
  id: "6b074b948b21c8ee56c84f94",
  url: "https://poshmark.com/listing/Vintage-Chanel-Quilted-Flap-Bag-Aged-Calfskin-Chain-6b074b948b21c8ee56c84f94",
  title: "Vintage Chanel Quilted Flap Bag",
  price: { amount: 1995, currency: "USD" },
  grade: "good",
  grade_basis: "seller_claim",
  defects: ["Chain leather frayed."],
  return_policy: { returnable: false, description: "Final sale" },
  images: ["https://img.example.com/1.jpg"],
  photos: [{ url: "https://img.example.com/1.jpg", mime_type: "image/png", bytes: 3, width: 2, height: 3, data: "AAEC" }],
  observed_at: "2026-11-26T00:00:00.000Z",
  meta: { cache: "miss", latency_ms: 1, attempts: 1 },
};

describe("tools option", () => {
  it("mounts only the tools it names", async () => {
    const wanted = [ToolName.ShoppingFashion, ToolName.ShoppingSimilar, ToolName.ShoppingItem, ToolName.CryptoCoin];
    const { tools } = await (await connect(testMcpy({ pages: [] }).mcpy, wanted)).listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...wanted].sort());
  });

  it("mounts every tool without the option", async () => {
    const { tools } = await (await connect(testMcpy({ pages: [] }).mcpy)).listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(Object.values(ToolName).sort());
  });
});

describe("shopping_item over MCP", () => {
  it("attaches each photo as image content after a line naming it, and keeps the bytes out of structuredContent", async () => {
    const api = { ...testMcpy({ pages: [] }).mcpy, shoppingItem: async () => ITEM } as unknown as McpyApi;
    const out = await (await connect(api)).callTool({ name: ToolName.ShoppingItem, arguments: { url: ITEM.url } });
    const content = out.content as { type: string; text?: string; data?: string; mimeType?: string }[];
    expect(content.map((c) => c.type)).toEqual(["text", "text", "image"]);
    expect(content[0]!.text).toMatch(/good \(seller\)[\s\S]*Disclosed defects\nChain leather frayed\.[\s\S]*Returnable: no/);
    expect(content[1]!.text).toBe(`Photo 1 of ${ITEM.title} (poshmark): https://img.example.com/1.jpg`);
    expect(content[2]).toMatchObject({ type: "image", data: "AAEC", mimeType: "image/png" });
    expect((out.structuredContent as ShoppingItemResult).photos).toEqual([{ url: "https://img.example.com/1.jpg", mime_type: "image/png", bytes: 3, width: 2, height: 3 }]);
  });
});
