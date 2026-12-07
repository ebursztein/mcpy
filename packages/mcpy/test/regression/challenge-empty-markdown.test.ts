/**
 * Regression (2026-11-29, production): Redfin answered 202 with an AWS WAF challenge, a page made
 * only of scripts. Converting it to markdown erased the scripts before the challenge check, so
 * mcpy served an empty page as a success and cached it; the same URL as html escalated. A page
 * whose markdown comes out empty is now judged on its HTML. Never delete these.
 */

import { describe, expect, it } from "vitest";
import { direct } from "mcpy/providers";
import { fakePages, page, responseAt, stubFetch, testMcpy } from "../helpers.js";

const URL = "https://www.redfin.com/TX/Austin/home/1";
const HTML = { "content-type": "text/html; charset=UTF-8" };
const WAF = `<!DOCTYPE html><html><head><script>window.awsWafCookieDomainList = [];window.gokuProps = {"key":"k"};</script></head><body><div id="challenge-container"></div><script>AwsWafIntegration.getToken();</script></body></html>`;
const CF_SCRIPT = `<script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>`;

function fetched(html: string, status: number) {
  const { fetch } = stubFetch((url) => responseAt(url, html, { status, headers: HTML }));
  const paid = fakePages("paid", page({ url: URL, finalUrl: URL, content: "# 5013 Rob Scott St" }), 0.0043);
  return { paid, mcpy: testMcpy({ pages: [direct(), paid], fetch }).mcpy };
}

describe("a challenge whose markdown is empty", () => {
  it("escalates instead of serving an empty page", async () => {
    const { mcpy, paid } = fetched(WAF, 202);
    const r = await mcpy.fetch({ url: URL });
    expect(r.content).toContain("5013 Rob Scott St");
    expect(paid.calls).toHaveLength(1);
  });

  it("does not pay for an ordinary page that carries Cloudflare's script", async () => {
    const { mcpy, paid } = fetched(`<html><body><h1>Shop</h1><p>Open daily.</p>${CF_SCRIPT}</body></html>`, 200);
    expect((await mcpy.fetch({ url: URL })).content).toContain("Open daily.");
    expect(paid.calls).toHaveLength(0);
  });

  it("does not pay for an empty page that is no challenge", async () => {
    const { mcpy, paid } = fetched("<html><body></body></html>", 202);
    expect((await mcpy.fetch({ url: URL })).content).toBe("");
    expect(paid.calls).toHaveLength(0);
  });
});
