/**
 * 2026-12-08: the owner kept being paged that Bright Data had hit its quota
 * while the account held thousands of credits. The SERP API relays Google's
 * own failures inside a 200 envelope (`status_code`), and the provider threw
 * them with Google's status: a Google 429 read as Bright Data's account
 * running out, and paged. Only a status Bright Data itself answers is about
 * the account. Never delete these.
 */

import { describe, expect, it } from "vitest";
import { ErrorCode, QuotaAlertKind } from "mcpy";
import { brightDataSearch } from "mcpy/providers";
import { quotaAlertFor } from "../../src/engine/quota.js";
import { stubFetch } from "../helpers.js";
import { failureOf, json, providerCall } from "../contract/call.js";

const serp = () => brightDataSearch({ apiKey: "k", zone: "serp_api1" });
const search = () => serp().search({ query: "x", type: "web", limit: 5, page: 1 }, providerCall(fetch));
let fetch: typeof globalThis.fetch;

describe("Bright Data quota alerts", () => {
  it.each([429, 402])("a search engine %i relayed in a 200 envelope is not an account alert", async (engineStatus) => {
    const stub = stubFetch(() => json({ status_code: engineStatus, headers: {}, body: "" }));
    fetch = stub.fetch;
    const failure = await failureOf(search());
    expect(failure.code).toBe(ErrorCode.UpstreamFailed);
    expect(failure.message).toContain(`search engine returned HTTP ${engineStatus}`);
    expect(quotaAlertFor(serp(), failure)).toBeUndefined();
  });

  it("still retries a relayed 429 once", async () => {
    const stub = stubFetch(() => json({ status_code: 429, headers: {}, body: "" }));
    fetch = stub.fetch;
    await failureOf(search());
    expect(stub.calls).toHaveLength(2);
  });

  it("leaves Bright Data's own 429 to the HTTP client's retries, without a second round", async () => {
    const stub = stubFetch(() => new Response("Too Many Requests", { status: 429 }));
    const failure = await failureOf(serp().search({ query: "x", type: "web", limit: 5, page: 1 }, providerCall(stub.fetch, 2)));
    expect(failure.status).toBe(429);
    // 1 send + 2 HTTP client retries; before the fix, the SERP loop ran all three again.
    expect(stub.calls).toHaveLength(3);
  });

  it("Bright Data's own 402 is still an out-of-credits alert", async () => {
    fetch = stubFetch(() => new Response("Insufficient balance", { status: 402 })).fetch;
    const failure = await failureOf(search());
    expect(quotaAlertFor(serp(), failure)).toEqual({ kind: QuotaAlertKind.OutOfCredits, provider: "brightdata", status: 402 });
  });
});
