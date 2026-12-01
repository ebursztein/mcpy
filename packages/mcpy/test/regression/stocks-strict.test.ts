/** Found merging the stock tools: they dropped unknown parameters silently, and ignored a client's tool list. */
import { describe, expect, it } from "vitest";
import { StockFundamentalsInputSchema, StockHistoryInputSchema, StockQuoteInputSchema } from "mcpy";

describe("stock tool inputs", () => {
  it.each([
    ["stock_quote", StockQuoteInputSchema, { symbols: ["AAPL"] }],
    ["stock_history", StockHistoryInputSchema, { symbol: "AAPL" }],
    ["stock_fundamentals", StockFundamentalsInputSchema, { symbol: "AAPL" }],
  ] as const)("%s refuses a parameter it does not take", (_name, schema, input) => {
    expect(schema.safeParse(input).success).toBe(true);
    const bad = schema.safeParse({ ...input, exchange: "NYSE" });
    expect(bad.error?.issues[0]?.message).toBe("exchange: unsupported parameter");
  });
});
