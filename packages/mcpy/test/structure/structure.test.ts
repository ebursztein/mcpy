/**
 * Architecture rules from docs/ARCHITECTURE.md, enforced on the source tree.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FetchInputSchema, FetchResultSchema, GrepInputSchema, GrepResultSchema, SearchInputSchema, SearchResultSchema } from "mcpy";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const SDK_SRC = join(ROOT, "packages/mcpy/src");
const SERVER_SRC = join(ROOT, "apps/server/src");
const WEB_SRC = join(ROOT, "apps/web/src");
const MAX_LINES = 300;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : /\.tsx?$/.test(path) ? [path] : [];
  });
}

const sdkFiles = walk(SDK_SRC);
const serverFiles = walk(SERVER_SRC);
// The Untitled UI components are copied in, not ours (their README).
const webFiles = walk(WEB_SRC).filter((f) => !f.includes("/untitled/"));
const testFiles = [...walk(join(ROOT, "packages/mcpy/test")), ...walk(join(ROOT, "apps/server/test"))];
const read = (path: string) => readFileSync(path, "utf8");
const rel = (path: string) => relative(ROOT, path);

describe("module size", () => {
  it.each([...sdkFiles, ...serverFiles, ...webFiles, ...testFiles].map((f) => [rel(f), f]))(`%s stays under ${MAX_LINES} lines`, (_name, file) => {
    expect(read(file).split("\n").length).toBeLessThanOrEqual(MAX_LINES);
  });
});

describe("layering", () => {
  it("the server only imports public SDK entry points", () => {
    const allowed = new Set(["mcpy", "mcpy/providers", "mcpy/telemetry", "mcpy/mcp", "mcpy/client"]);
    for (const file of serverFiles) {
      for (const [, spec] of read(file).matchAll(/from\s+"([^"]+)"/g)) {
        if (spec.startsWith("mcpy") || spec.includes("packages/mcpy")) expect(allowed, `${rel(file)} imports ${spec}`).toContain(spec);
      }
    }
  });

  it("the MCP adapter and REST client depend on the public API only", () => {
    for (const name of ["mcp.ts", "client.ts"]) {
      const source = read(join(SDK_SRC, name));
      expect(source, name).not.toMatch(/from "\.\/(engine|providers|http)\//);
    }
  });

  it("providers reach the network only through HttpClient", () => {
    for (const file of sdkFiles.filter((f) => f.includes("/providers/"))) {
      // Bare `fetch(` and global aliases (globalThis.fetch, self.fetch, window.fetch).
      expect(read(file), rel(file)).not.toMatch(/(^|[^.\w])fetch\s*\(|\b(globalThis|self|window)\s*\.\s*fetch\b|\[\s*["']fetch["']\s*\]/m);
    }
  });

  it("each built-in provider lives in its own folder with an index", () => {
    const dirs = readdirSync(join(SDK_SRC, "providers")).filter((d) => statSync(join(SDK_SRC, "providers", d)).isDirectory());
    expect(dirs.sort()).toEqual(["ademe", "alphavantage", "arxiv", "ban", "bdnb", "bienici", "brightdata", "cadastre", "carte-loyers", "cloudflare-browser", "coingecko", "coinmetrics", "dash", "direct", "dvf", "edgar", "firecrawl", "georisques", "gpu", "kaspa", "mempool", "miningpoolstats", "nasdaq", "openalex", "pubmed", "rent-caps-fr", "rnic", "semantic-scholar", "serpent", "workers-ai", "yahoo"]);
    for (const d of dirs) expect(statSync(join(SDK_SRC, "providers", d, "index.ts")).isFile()).toBe(true);
  });

  // workerd treats every named export as an entrypoint; Durable Object classes must be exported here.
  it("the Worker entry module exports only its default handler and its Durable Object classes", () => {
    const source = read(join(SERVER_SRC, "index.ts"));
    const DURABLE_OBJECTS = ['export { ClientBudget } from "./budget.js";', 'export { UsageLog } from "./usage/log.js";'];
    const lines = source.split("\n").filter((l) => /^export\s+(?!default\b)/.test(l));
    expect(lines).toEqual(DURABLE_OBJECTS);
  });
});

describe("public contract hides providers", () => {
  const schemas = { FetchInputSchema, GrepInputSchema, SearchInputSchema, FetchResultSchema, GrepResultSchema, SearchResultSchema };
  it.each(Object.entries(schemas))("%s has no provider field", (_name, schema) => {
    expect(JSON.stringify(schema.toJSONSchema())).not.toMatch(/provider/i);
  });
});
