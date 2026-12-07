/** REST routes shared by the server and the REST client. */

import type { z } from "zod";
import { enumOf } from "../enums.js";

export const RestRoute = {
  Fetch: "/v1/fetch",
  FetchBatch: "/v1/fetch/batch",
  Grep: "/v1/grep",
  Search: "/v1/search",
  Papers: "/v1/papers",
  Shopping: "/v1/shopping",
  ShoppingCards: "/v1/shopping/cards",
  ShoppingItem: "/v1/shopping/item",
  ShoppingFashion: "/v1/shopping/fashion",
  ShoppingSimilar: "/v1/shopping/similar",
  CryptoMarket: "/v1/crypto/market",
  CryptoCoin: "/v1/crypto/coin",
  StockQuote: "/v1/stocks/quote",
  StockHistory: "/v1/stocks/history",
  StockFundamentals: "/v1/stocks/fundamentals",
  RealEstateFrProperty: "/v1/realestate/fr/property",
} as const;
export type RestRoute = (typeof RestRoute)[keyof typeof RestRoute];

/** MCP tool names: what a client is given access to (registerMcpyTools' tools). */
const toolName = enumOf({
  Fetch: "web_fetch",
  Grep: "web_grep",
  Search: "web_search",
  Papers: "paper_search",
  Shopping: "shopping_search",
  ShoppingCards: "shopping_cards",
  ShoppingItem: "shopping_item",
  ShoppingFashion: "shopping_fashion",
  ShoppingSimilar: "shopping_similar",
  CryptoMarket: "crypto_market",
  CryptoCoin: "crypto_coin",
  StockQuote: "stock_quote",
  StockHistory: "stock_history",
  StockFundamentals: "stock_fundamentals",
  RealEstateFrProperty: "realestate_fr_property",
} as const);
export const ToolName = toolName.values;
export const ToolNameSchema = toolName.schema;
export type ToolName = z.infer<typeof ToolNameSchema>;
