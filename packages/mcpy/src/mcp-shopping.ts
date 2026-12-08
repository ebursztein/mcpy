/**
 * The shopping MCP tools: mounted by registerMcpyTools, rendered here.
 * Search tools return listings as text and structuredContent; shopping_item
 * also attaches its photos as MCP image content (each one after a line
 * naming it), and its structuredContent keeps the photo facts without the
 * bytes.
 */

import type { McpServer } from "@modelcontextprotocol/server";
import { openOutput } from "./api/output.js";
import { advertised } from "./api/input.js";
import { ToolName } from "./api/routes.js";
import { toMcpyError } from "./errors.js";
import type { McpyApi } from "./schemas.js";
import { ShoppingCardsInputSchema } from "./services/shopping/cards.js";
import { ShoppingFashionInputSchema } from "./services/shopping/fashion.js";
import { ShoppingItemInputSchema, ShoppingItemResultSchema, type ShoppingItemResult } from "./services/shopping/item-schema.js";
import { ShoppingSearchInputSchema, ShoppingSearchResultSchema, type Listing, type ShoppingSearchResult } from "./services/shopping/schema.js";
import { ShoppingSimilarInputSchema, ShoppingSimilarResultSchema, type ShoppingSimilarResult } from "./services/shopping/similar.js";

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
type ToolResult = { content: Content[]; structuredContent?: Record<string, unknown>; isError?: boolean };

const READ_ONLY = { readOnlyHint: true, openWorldHint: true } as const;

const ok = (result: object, text: string): ToolResult => ({ content: [{ type: "text", text }], structuredContent: result as Record<string, unknown> });
const fail = (err: unknown): ToolResult => ({ content: [{ type: "text", text: JSON.stringify(toMcpyError(err).toJSON()) }], isError: true });

export function listingLine(l: Listing): string {
  const price = l.price ? `${l.price.amount} ${l.price.currency}` : "no price";
  const size = l.sizes?.length ? `size ${l.sizes.slice(0, 6).join("/")}${l.size_system ? ` ${l.size_system.toUpperCase()}` : ""}` : undefined;
  const facts = [
    l.marketplace,
    price,
    l.brand,
    l.format,
    l.auction?.bids !== undefined ? `${l.auction.bids} bids` : undefined,
    l.grade ? `${l.grade.replace("_", " ")}${l.grade_basis === "seller_claim" ? " (seller)" : ""}` : (l.card_condition ?? l.condition),
    size,
    l.colors?.join("/"),
    l.language,
    l.seller?.name,
    l.posted_at ?? l.posted_text,
    l.status && l.status !== "available" ? l.status : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  return `${l.title}\n   ${facts}\n   ${l.url}`;
}

const sitesLine = (r: Pick<ShoppingSearchResult, "marketplaces">) =>
  r.marketplaces.map((m) => `${m.marketplace}: ${m.status}${m.failure ? ` (${m.failure})` : ""}${m.results ? `, ${m.results}` : ""}${m.ignored?.length ? `, ignored ${m.ignored.join("/")}` : ""}`).join("; ");

const cacheNote = (meta: { cache: string; latency_ms: number }) => `cache: ${meta.cache}, ${meta.latency_ms} ms`;

export function renderShopping(r: ShoppingSearchResult): string {
  const body = r.results.map((l, i) => `${i + 1}. ${listingLine(l)}`).join("\n\n");
  const more = r.next_cursor ? "\nMore: pass next_cursor as cursor." : "";
  return `Shopping: ${r.query} (${cacheNote(r.meta)})\nSites: ${sitesLine(r)}\n---\n${body || "No listings."}${more}`;
}

export function renderShoppingItem(r: ShoppingItemResult): string {
  const block = (title: string, lines: string[] | undefined) => (lines?.length ? `\n---\n${title}\n${lines.join("\n")}` : "");
  const pairs = (rec: Record<string, string> | undefined) => (rec ? Object.entries(rec).map(([k, v]) => `${k}: ${v}`) : undefined);
  const policy = r.return_policy ? [r.return_policy.returnable === undefined ? "Returnable: not stated" : `Returnable: ${r.return_policy.returnable ? "yes" : "no"}`, r.return_policy.description ?? ""].filter(Boolean) : undefined;
  return (
    listingLine(r as Listing) +
    (r.description ? `\n---\n${r.description}` : "") +
    block("Details", pairs(r.details)) +
    block("Measurements", pairs(r.measurements)) +
    block("Condition notes", r.condition_notes) +
    block("Disclosed defects", r.defects) +
    block("Return policy", policy) +
    block("Photo failures", r.photo_failures?.map((f) => `${f.url}: ${f.reason}`))
  );
}

export function renderSimilar(r: ShoppingSimilarResult): string {
  const body = r.results.map((l, i) => `${i + 1}. ${listingLine(l)}`).join("\n\n");
  return `Similar (${r.mode}) to: ${listingLine(r.source)}\nSearched: ${r.query} (${cacheNote(r.meta)})\nSites: ${sitesLine(r)}\n---\n${body || "No similar listings."}`;
}

/** shopping_item: the text, then each photo after a line naming it; structuredContent without the bytes. */
function itemResult(r: ShoppingItemResult): ToolResult {
  const photos = r.photos ?? [];
  const content: Content[] = [{ type: "text", text: renderShoppingItem(r) }];
  photos.forEach((p, i) => {
    if (!p.data) return;
    content.push({ type: "text", text: `Photo ${i + 1} of ${r.title} (${r.marketplace}): ${p.url}` }, { type: "image", data: p.data, mimeType: p.mime_type });
  });
  const structured = { ...r, ...(photos.length ? { photos: photos.map(({ data: _d, ...p }) => p) } : {}) };
  return { content, structuredContent: structured as Record<string, unknown> };
}

export function registerShoppingTools(server: McpServer, api: McpyApi, allowed: ReadonlySet<string>): void {
  if (allowed.has(ToolName.Shopping))
    server.registerTool(
      ToolName.Shopping,
      {
        title: "Shopping Search",
        description:
          "Search marketplaces, classifieds and auction sites (eBay by country, Yahoo Auctions, Mercari, Leboncoin, OLX, Vinted, Poshmark and more) and get one listing per row: price and currency as stated, format (fixed price, auction with bids and end time, wanted), condition, seller, shipping, location, posting time. Each site reports ok, empty or failed (blocked, redesigned...) and which filters it ignored. Default sort is newest first; min_price is in each site's currency. For trading cards (game, card grade, printed language), use shopping_cards; for clothes, shoes and bags (resale grade, size, color), shopping_fashion.",
        inputSchema: advertised(ShoppingSearchInputSchema),
        outputSchema: openOutput(ShoppingSearchResultSchema),
        annotations: READ_ONLY,
      },
      async (input) => api.shopping(input).then((r) => ok(r, renderShopping(r)), fail),
    );

  if (allowed.has(ToolName.ShoppingCards))
    server.registerTool(
      ToolName.ShoppingCards,
      {
        title: "Shopping Cards",
        description:
          "shopping_search for trading cards (Pokémon, Magic, Yu-Gi-Oh, One Piece, Lorcana): card marketplaces (Cardmarket, TCGplayer, CardTrader), card shops (Hareruya, Yuyutei, Cardrush...) and any other site, e.g. eBay narrowed to a game. Same listings and site reports, plus each card's grade and printed language; filter by game, card_condition (this grade or better) and language. Card marketplaces return every seller's offer on the product pages they open, a few per site per call; next_cursor opens the next ones.",
        inputSchema: advertised(ShoppingCardsInputSchema),
        outputSchema: openOutput(ShoppingSearchResultSchema),
        annotations: READ_ONLY,
      },
      async (input) => api.shoppingCards(input).then((r) => ok(r, renderShopping(r)), fail),
    );

  if (allowed.has(ToolName.ShoppingFashion))
    server.registerTool(
      ToolName.ShoppingFashion,
      {
        title: "Shopping Fashion",
        description:
          "Search second-hand and discounted designer fashion (The RealReal, Poshmark, Gilt, Vinted, eBay by default) for clothes, shoes and bags. Each listing states its resale grade (new, pristine, excellent, very good, good, fair, poor) and who graded it (the store, or the seller's claim), brand, sizes and colors. Keeps very good or better unless grade is set lower; filter by size, size_system, color and price. Sites that cannot state a filter report it ignored. No photos here: shopping_item attaches them, shopping_similar finds more like one listing.",
        inputSchema: advertised(ShoppingFashionInputSchema),
        outputSchema: openOutput(ShoppingSearchResultSchema),
        annotations: READ_ONLY,
      },
      async (input) => api.shoppingFashion(input).then((r) => ok(r, renderShopping(r)), fail),
    );

  if (allowed.has(ToolName.ShoppingSimilar))
    server.registerTool(
      ToolName.ShoppingSimilar,
      {
        title: "Shopping Similar",
        description:
          "Find listings like one listing (its marketplace and id from a shopping search; fashion stores, Vinted and eBay): exact (the same model), style (the same look), cheaper (the same look for less), same_brand, same_category or same_shape (toe, heel, bag type). Reads the listing, searches the stores of its kind (the fashion stores for fashion, else the listing's own site, or the marketplaces given) and ranks what it finds, best match first.",
        inputSchema: advertised(ShoppingSimilarInputSchema),
        outputSchema: openOutput(ShoppingSimilarResultSchema),
        annotations: READ_ONLY,
      },
      async (input) => api.shoppingSimilar(input).then((r) => ok(r, renderSimilar(r)), fail),
    );

  if (allowed.has(ToolName.ShoppingItem))
    server.registerTool(
      ToolName.ShoppingItem,
      {
        title: "Shopping Item",
        description:
          "Read one listing from a shopping search result URL: the same fields plus the full description, all photo URLs and item specifics, and for fashion the measurements, condition notes, disclosed defects and return policy. Attaches the first photo (images: 0 to 4) to show beside the listing. Not for card marketplaces (Cardmarket, TCGplayer, CardTrader), where shopping_cards already returns each seller's offer; sites whose listing pages are app shells may fail.",
        inputSchema: advertised(ShoppingItemInputSchema),
        outputSchema: openOutput(ShoppingItemResultSchema),
        annotations: READ_ONLY,
      },
      async (input) => api.shoppingItem(input).then(itemResult, fail),
    );
}
