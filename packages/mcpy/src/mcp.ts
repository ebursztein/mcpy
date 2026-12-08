/**
 * `mcpy/mcp`: mounts the mcpy tools on an MCP server. Takes any McpyApi,
 * so the tools can run in-process (createMcpy) or proxy a hosted server
 * (McpyClient). Results go out as structuredContent plus a readable text.
 */

import type { McpServer } from "@modelcontextprotocol/server";
import { openOutput } from "./api/output.js";
import { advertised } from "./api/input.js";
import { ToolName } from "./api/routes.js";
import { toMcpyError } from "./errors.js";
import { registerCryptoTools } from "./mcp-crypto.js";
import { registerRealEstateTools } from "./mcp-realestate.js";
import { registerStockTools } from "./mcp-stocks.js";
import {
  FetchInputSchema,
  FetchResultSchema,
  GrepInputSchema,
  GrepResultSchema,
  SearchInputSchema,
  SearchResultSchema,
  type FetchResult,
  type GrepResult,
  type McpyApi,
  type SearchHit,
  type SearchResult,
} from "./schemas.js";
import { PaperSearchInputSchema, PaperSearchResultSchema, type PaperSearchResult } from "./schemas-papers.js";
import { registerShoppingTools } from "./mcp-shopping.js";

export { listingLine, renderShopping, renderShoppingItem, renderSimilar } from "./mcp-shopping.js";
export { openOutput } from "./api/output.js";

type ToolResult = {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

function ok(result: object, text: string): ToolResult {
  return { content: [{ type: "text", text }], structuredContent: result as Record<string, unknown> };
}

function fail(err: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(toMcpyError(err).toJSON()) }], isError: true };
}

function cacheNote(meta: { cache: string; latency_ms: number }): string {
  return `cache: ${meta.cache}, ${meta.latency_ms} ms`;
}

export function renderFetch(r: FetchResult): string {
  const header = [
    `URL: ${r.final_url}`,
    r.title ? `Title: ${r.title}` : "",
    `Status: ${r.status || "unknown"} (${cacheNote(r.meta)})`,
    `Showing ${r.offset}-${r.offset + r.content.length} of ${r.total_chars} chars`,
    r.next_offset !== undefined ? `More: call again with offset=${r.next_offset} version=${r.version}` : "",
    r.tip ? `Tip: ${r.tip}` : "",
  ].filter(Boolean);
  return `${header.join("\n")}\n---\n${r.content}`;
}

export function renderGrep(r: GrepResult, pattern: string): string {
  const head = `URL: ${r.final_url}\nMatches: ${r.matches}${r.more_matches ? " (more exist)" : ""} in ${r.total_lines} lines (${cacheNote(r.meta)})`;
  return `${head}\n---\n${r.matches ? r.output : `No matches for /${pattern}/i`}${r.truncated ? "\n[output truncated]" : ""}`;
}

/** The optional facts of a hit, as one compact line. */
function facts(h: SearchHit): string {
  const parts = [
    h.publisher,
    h.date,
    h.company,
    h.location,
    h.price,
    h.rating !== undefined ? `${h.rating}★${h.reviews !== undefined ? ` (${h.reviews})` : ""}` : undefined,
    h.address,
    h.phone,
    h.duration,
    h.sources > 1 ? `${h.sources} sources` : undefined,
  ].filter(Boolean);
  return parts.length ? `\n   ${parts.join(" · ")}` : "";
}

export function renderSearch(r: SearchResult): string {
  const body = r.results.map((h, i) => `${i + 1}. ${h.title}\n   ${h.url}${facts(h)}${h.snippet ? `\n   ${h.snippet}` : ""}`).join("\n\n");
  const page = r.page > 1 ? `, page ${r.page}` : "";
  return `Query: ${r.query} (${r.type}${page}; ${cacheNote(r.meta)})\n---\n${body || "No results."}`;
}

export function renderPapers(r: PaperSearchResult): string {
  const body = r.results
    .map((p, i) => {
      const authors = p.authors.length ? `${p.authors.slice(0, 3).join(", ")}${p.authors_total > 3 ? " et al." : ""}` : "";
      const facts = [authors, p.year, p.venue, p.citations !== undefined ? `${p.citations} citations` : undefined, p.sources > 1 ? `${p.sources} sources` : undefined]
        .filter((x) => x !== undefined && x !== "")
        .join(" · ");
      const links = [p.url, p.pdf_url && p.pdf_url !== p.url ? `PDF: ${p.pdf_url}` : undefined].filter(Boolean).join("\n   ");
      return `${i + 1}. ${p.title}\n   ${facts}\n   ${links}${p.abstract ? `\n   ${p.abstract}` : ""}`;
    })
    .join("\n\n");
  const page = r.page > 1 ? `, page ${r.page}` : "";
  const about = [r.query, r.author ? `by ${r.author}` : undefined].filter(Boolean).join(" ");
  return `Papers: ${about} (${r.sort}${page}; ${cacheNote(r.meta)})\n---\n${body || "No papers found."}`;
}

const READ_ONLY = { readOnlyHint: true, openWorldHint: true } as const;

export interface McpyToolsOptions {
  /** Mount only these tools (default: every tool). */
  tools?: readonly ToolName[];
}

export function registerMcpyTools(server: McpServer, api: McpyApi, options: McpyToolsOptions = {}): void {
  const allowed: ReadonlySet<string> = new Set<string>(options.tools ?? Object.values(ToolName));
  if (allowed.has(ToolName.Fetch))
    server.registerTool(
      ToolName.Fetch,
      {
        title: "Web Fetch",
        description:
          "Fetch a web page as clean markdown (or raw HTML). Handles blocked pages automatically. For pages that load their content with JavaScript (an app shell, prices missing), pass render: true, and wait_ms if it needs time. For APIs, pass method (POST, PUT, PATCH, DELETE, HEAD) with a body (JSON or form) and headers; a write reaches the site every time unless you pass max_age. Long pages come in parts: pass next_offset as offset and the version to continue, or pass script to run JavaScript on the whole page and get back only what it returns.",
        inputSchema: advertised(FetchInputSchema),
        outputSchema: openOutput(FetchResultSchema),
        annotations: READ_ONLY,
      },
      async (input) => api.fetch(input).then((r) => ok(r, renderFetch(r)), fail),
    );

  if (allowed.has(ToolName.Grep))
    server.registerTool(
      ToolName.Grep,
      {
        title: "Web Grep",
        description:
          "Fetch a page and return only the lines matching a case-insensitive regex, with context. Far cheaper on context than reading a whole page when you know what you are looking for.",
        inputSchema: advertised(GrepInputSchema),
        outputSchema: openOutput(GrepResultSchema),
        annotations: READ_ONLY,
      },
      async (input) => api.grep(input).then((r) => ok(r, renderGrep(r, input.pattern)), fail),
    );

  if (allowed.has(ToolName.Search))
    server.registerTool(
      ToolName.Search,
      {
        title: "Web Search",
        description:
          "Search the web, news, images, videos, shopping, jobs or places. Filter by country, language, recency (hour/day/week/month/year) and sites. Read a result with web_fetch.",
        inputSchema: advertised(SearchInputSchema),
        outputSchema: openOutput(SearchResultSchema),
        annotations: READ_ONLY,
      },
      async (input) => api.search(input).then((r) => ok(r, renderSearch(r)), fail),
    );

  if (allowed.has(ToolName.Papers))
    server.registerTool(
      ToolName.Papers,
      {
        title: "Paper Search",
        description:
          "Search scholarly papers (journals, conferences, arXiv preprints). Returns title, authors, year, venue, citations, abstract and links, including a free PDF when one exists. Filter by author, year range or open access (the query is optional when an author is given); sort by relevance, citations or newest. mode=thorough combines several indexes.",
        inputSchema: advertised(PaperSearchInputSchema),
        outputSchema: openOutput(PaperSearchResultSchema),
        annotations: READ_ONLY,
      },
      async (input) => api.papers(input).then((r) => ok(r, renderPapers(r)), fail),
    );

  registerShoppingTools(server, api, allowed);
  registerCryptoTools(server, api, allowed);
  registerStockTools(server, api, allowed);
  registerRealEstateTools(server, api, allowed);
}
