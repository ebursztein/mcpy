/**
 * The per-call fee: every call a signed-in person makes costs at least a little of their budget,
 * cache hits and free sources included, for the Worker, storage and log behind it. Admins and
 * their own keys pay none. People see it only as part of what their calls cost, never apart.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spentToday } from "../../src/budget.js";
import type { Env } from "../../src/env.js";
import type { CallRow } from "../../src/usage/schema.js";
import { ALICE, OWNER, signedIn, siteEnv, stubGithub, type FakePerson } from "./accounts-harness.js";
import { ARTICLE_HOST, ARTICLE_HTML, articleUrl, call } from "./harness.js";

const FEE = 0.001;

const article = (url: string) => (new URL(url).hostname === ARTICLE_HOST ? new Response(ARTICLE_HTML, { status: 200, headers: { "Content-Type": "text/html" } }) : new Response("not found", { status: 404 }));

beforeEach(() => void stubGithub([ALICE, OWNER], article));
afterEach(() => vi.unstubAllGlobals());

async function keyOf(env: Env, who: FakePerson): Promise<{ client: string; key: string }> {
  const browser = await signedIn(env, who);
  const { client } = (await browser.json<{ client: string }>("/api/site/me")).body;
  return { client, ...(await browser.json<{ key: string }>("/api/site/keys", { body: { label: "k" } })).body };
}

const fetchPage = (env: Env, key: string, url = articleUrl()) => call("/v1/fetch", { env, key, body: { url } });

describe("the per-call fee", () => {
  it("counts every call of a person against their budget, a free one and a cache hit too, as part of its cost", async () => {
    const env = siteEnv({ PERSON_CALL_FEE_USD: String(FEE) });
    const alice = await keyOf(env, ALICE);
    const url = articleUrl();
    expect((await fetchPage(env, alice.key, url)).status).toBe(200);
    expect((await fetchPage(env, alice.key, url)).status).toBe(200); // from the cache
    expect(await spentToday(env.BUDGET!, alice.client)).toBeCloseTo(2 * FEE, 9);

    // The person sees one cost, the one their budget counts: nothing names the fee apart.
    const usage = await (await call("/v1/usage", { env, key: alice.key })).json();
    expect((usage as { totals: object }).totals).toMatchObject({ calls: 2, cost_usd: 2 * FEE, paid_calls: 2 });
    const log = (await (await call("/v1/usage/log", { env, key: alice.key })).json()) as { calls: CallRow[] };
    expect(log.calls.map((c) => c.cost_usd)).toEqual([FEE, FEE]);
    expect(JSON.stringify([usage, log])).not.toContain("fee");
    const me = (await (await signedIn(env, ALICE)).json<{ budget: object }>("/api/site/me")).body;
    expect(JSON.stringify(me)).not.toContain("fee");
    expect(me.budget).toMatchObject({ stops_all_calls: true });
  });

  it("refuses every call once the budget cannot hold the fee, the cache included, until midnight UTC", async () => {
    const env = siteEnv({ PERSON_CALL_FEE_USD: String(FEE), PERSON_DAILY_BUDGET_USD: String(2 * FEE) });
    const alice = await keyOf(env, ALICE);
    const url = articleUrl();
    expect((await fetchPage(env, alice.key, url)).status).toBe(200);
    expect((await fetchPage(env, alice.key, url)).status).toBe(200);
    const refused = await fetchPage(env, alice.key, url);
    expect(refused.status).toBe(429);
    expect(refused.headers.get("Retry-After")).toMatch(/^\d+$/);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe("budget_exceeded");
    expect(await spentToday(env.BUDGET!, alice.client)).toBeCloseTo(2 * FEE, 9);
  });

  it("is not charged to an admin or their keys", async () => {
    const env = siteEnv({ PERSON_CALL_FEE_USD: String(FEE), ADMIN_ACCOUNTS: `github:${OWNER.id}` });
    const owner = await keyOf(env, OWNER);
    expect((await fetchPage(env, owner.key)).status).toBe(200);
    expect(await spentToday(env.BUDGET!, owner.client)).toBe(0);
    expect((await (await signedIn(env, OWNER)).json<{ budget: object }>("/api/site/me")).body.budget).toMatchObject({ stops_all_calls: false });
  });

  it("is off at 0", async () => {
    const env = siteEnv({ PERSON_CALL_FEE_USD: "0" });
    const alice = await keyOf(env, ALICE);
    expect((await fetchPage(env, alice.key)).status).toBe(200);
    expect(await spentToday(env.BUDGET!, alice.client)).toBe(0);
  });
});
