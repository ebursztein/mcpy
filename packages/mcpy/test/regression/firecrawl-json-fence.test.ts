// 2026-12-06, a ChatGPT task's script on mempool.space's hashrate API failed
// with "Unexpected token '`'": when Firecrawl served the JSON in markdown mode
// it came back as a ```json fenced block, where a direct fetch returns the body
// as sent. A body that is not HTML now comes back as sent from Firecrawl too.
import { describe, expect, it } from "vitest";
import { ContentKind, PageFormat, UserAgentProfile } from "mcpy";
import { firecrawl } from "mcpy/providers";
import { stubFetch } from "../helpers.js";
import { json, providerCall } from "../contract/call.js";

const URL_IN = "https://mempool.space/api/v1/fees/recommended";
const BODY = '{"fastestFee":2,"halfHourFee":1}';
const scrape = (markdown: string, contentType: string) => ({ success: true, data: { markdown, metadata: { statusCode: 200, contentType, url: URL_IN } } });
const page = async (markdown: string, contentType: string) => {
  const { fetch } = stubFetch(() => json(scrape(markdown, contentType)));
  return firecrawl({ apiKey: "fc-test" }).fetchPage({ url: URL_IN, format: PageFormat.Markdown, userAgent: UserAgentProfile.Default }, providerCall(fetch));
};

describe("Firecrawl markdown of a body that is not HTML", () => {
  it("returns JSON as the server sent it, not fenced", async () => {
    const p = await page("```json\n" + BODY + "\n```", "application/json; charset=utf-8");
    expect(p.content).toBe(BODY);
    expect(p.kind).toBe(ContentKind.Json);
    expect(() => JSON.parse(p.content)).not.toThrow();
  });

  it("unwraps plain text too, and leaves an HTML page's markdown alone", async () => {
    expect((await page("```\nline one\nline two\n```", "text/plain")).content).toBe("line one\nline two");
    const md = "# Title\n\n```json\n{}\n```";
    expect((await page(md, "text/html")).content).toBe(md);
  });
});
