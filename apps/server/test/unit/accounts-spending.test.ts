/**
 * What signed-in people may spend. Review 2026-11-30: 50 calls at once spent
 * $1.00 on a $0.05 cap, and an unreachable budget lifted every cap.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { personSpendLimit, SIGNED_IN_BUDGET } from "../../src/accounts/spending.js";
import { dailySpendLimit, spentToday, type BudgetNamespaceLike } from "../../src/budget.js";
import type { Env } from "../../src/env.js";
import { ALICE, OWNER, signedIn, siteEnv, stubGithub, type FakePerson } from "./accounts-harness.js";
import { budgetNamespace, call } from "./harness.js";

const BOB: FakePerson = { id: 102, login: "bob", email: "bob@example.org" };
const COST = 0.02;

beforeEach(() => void stubGithub());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Firecrawl answering searches after a real delay: the window in which a burst used to slip past. */
function slowSearches(delayMs = 30) {
  let paid = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const { url } = new Request(input);
    if (!url.includes("firecrawl")) return new Response("not found", { status: 404 });
    paid += 1;
    await new Promise((done) => setTimeout(done, delayMs));
    return Response.json({ success: true, data: { web: [{ url: "https://example.org/", title: "t", description: "d" }] } });
  }));
  return () => paid;
}

// The per-call fee is off: these count paid attempts to the cent (accounts-call-fee.test.ts covers it).
const paidEnv = (vars: Record<string, unknown> = {}) => siteEnv({ FIRECRAWL_API_KEY: "fc", FIRECRAWL_USD_PER_CREDIT: String(COST / 2), PERSON_CALL_FEE_USD: "0", ...vars });

async function keyOf(env: Env, who: FakePerson): Promise<{ client: string; key: string }> {
  stubGithub([ALICE, BOB, OWNER]);
  const browser = await signedIn(env, who);
  const { client } = (await browser.json<{ client: string }>("/api/site/me")).body;
  return { client, ...(await browser.json<{ key: string }>("/api/site/keys", { body: { label: "k" } })).body };
}

const search = (env: Env, key: string, i: number) => call(`/v1/search?query=${encodeURIComponent(`q ${i} ${key.slice(-6)}`)}&max_age=0`, { env, key });

describe("a burst of paid calls", () => {
  it("never goes past the person's cap", async () => {
    const env = paidEnv({ PERSON_DAILY_BUDGET_USD: "0.05" });
    const alice = await keyOf(env, ALICE);
    const paid = slowSearches();
    const answers = await Promise.all(Array.from({ length: 30 }, (_, i) => search(env, alice.key, i)));
    expect(paid()).toBe(2);
    expect(answers.filter((a) => a.status === 200)).toHaveLength(2);
    expect(await spentToday(env.BUDGET!, alice.client)).toBeCloseTo(0.04, 9);
  });

  it("never goes past the ceiling, whoever the callers are, and a refused call costs its caller nothing", async () => {
    const env = paidEnv({ PERSON_DAILY_BUDGET_USD: "0.5", SIGNED_IN_DAILY_BUDGET_USD: "0.1" });
    const people = [await keyOf(env, ALICE), await keyOf(env, BOB)];
    const paid = slowSearches();
    await Promise.all(Array.from({ length: 30 }, (_, i) => search(env, people[i % 2]!.key, i)));
    expect(paid()).toBeLessThanOrEqual(5);
    expect(paid()).toBeGreaterThan(0);
    const spent = await Promise.all(people.map((p) => spentToday(env.BUDGET!, p.client)));
    expect(spent[0]! + spent[1]!).toBeCloseTo(paid() * COST, 9);
    expect(await spentToday(env.BUDGET!, SIGNED_IN_BUDGET)).toBeCloseTo(paid() * COST, 9);
  });

  it("is in the usage log at what it cost", async () => {
    const env = paidEnv();
    const alice = await keyOf(env, ALICE);
    slowSearches(0);
    const answer = await search(env, alice.key, 1);
    expect(answer.headers.get("X-Mcpy-Cost-Usd")).toBe(String(COST));
    const { totals } = (await (await call("/v1/usage", { env, key: alice.key })).json()) as { totals: { cost_usd: number; paid_calls: number } };
    expect(totals).toMatchObject({ cost_usd: COST, paid_calls: 1 });
  });
});

describe("an unreachable budget", () => {
  const down = { idFromName: (n: string) => n, get: () => ({ fetch: async () => new Response("down", { status: 503 }) }) } as unknown as BudgetNamespaceLike;

  it("pays for nothing a person asks, and still serves a configured key", async () => {
    const env = paidEnv({ PERSON_DAILY_BUDGET_USD: "1", MCPY_CLIENTS: "cardy:cardy-key-0123456789abcdef", DAILY_BUDGET_USD: "1" });
    const alice = await keyOf(env, ALICE);
    const paid = slowSearches(0);
    const broken = { ...env, BUDGET: down };
    expect((await search(broken, alice.key, 1)).status).not.toBe(200);
    expect(paid()).toBe(0);
    expect((await search(broken, "cardy-key-0123456789abcdef", 2)).status).toBe(200);
    expect(paid()).toBe(1);
  });

  it("gives a person's cap back when only the ceiling could not answer", async () => {
    const ns = budgetNamespace();
    const half: BudgetNamespaceLike = { idFromName: (n) => n, get: (id) => ((id as unknown as string) === SIGNED_IN_BUDGET ? down.get(id) : ns.get(id)) };
    await expect(personSpendLimit(half, [{ budget: "u-aaaaaaaa", capUsd: 1 }, { budget: SIGNED_IN_BUDGET, capUsd: 5 }]).take(0.1)).rejects.toThrow(/503/);
    expect(await spentToday(ns, "u-aaaaaaaa")).toBe(0);
  });

  it("spends nothing paid when there is nowhere to count it", async () => {
    expect(await personSpendLimit(undefined, [{ budget: "u-aaaaaaaa", capUsd: 10 }]).take(0.01)).toBe(false);
  });
});

describe("caps and the ceiling", () => {
  it("fill to the cent and no further", async () => {
    const limit = personSpendLimit(budgetNamespace(), [{ budget: "u-aaaaaaaa", capUsd: 0.3 }]);
    expect([await limit.take(0.1), await limit.take(0.1), await limit.take(0.1), await limit.take(0.0001)]).toEqual([true, true, true, false]);
  });

  it("start again at UTC midnight", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-11-30T23:59:00Z"), toFake: ["Date"] });
    const limit = personSpendLimit(budgetNamespace(), [{ budget: "u-aaaaaaaa", capUsd: 0.1 }]);
    expect([await limit.take(0.1), await limit.take(0.1)]).toEqual([true, false]);
    vi.setSystemTime(Date.parse("2026-12-01T00:00:01Z"));
    expect(await limit.take(0.1)).toBe(true);
  });

  it("leave an admin, and anyone whose cap an admin set, outside the ceiling", async () => {
    const env = paidEnv({ SIGNED_IN_DAILY_BUDGET_USD: "0" });
    const owner = await signedIn(env, OWNER);
    const alice = await keyOf(env, ALICE);
    const bob = await keyOf(env, BOB);
    stubGithub([ALICE, BOB, OWNER]);
    expect((await owner.json(`/api/site/admin/people/${alice.client}`, { method: "PATCH", body: { cap_usd: 2 } })).status).toBe(200);
    const list = (await owner.json<{ people: { client: string; under_ceiling: boolean }[] }>("/api/site/admin/people")).body.people;
    expect(Object.fromEntries(list.map((p) => [p.client, p.under_ceiling]))).toMatchObject({ [alice.client]: false, [bob.client]: true });
    slowSearches(0);
    expect((await search(env, alice.key, 1)).status).toBe(200);
    expect((await search(env, bob.key, 2)).status).not.toBe(200);
  });

  it("say on the website when paid sources are paused, and for whom", async () => {
    const env = siteEnv();
    const [alice, owner] = [await signedIn(env, ALICE), await signedIn(env, OWNER)];
    await dailySpendLimit(env.BUDGET!, SIGNED_IN_BUDGET, 5).record(5);
    const budget = async (who: typeof alice) => (await who.json<{ budget: { paused: boolean; everyone_paused: boolean } }>("/api/site/me")).body.budget;
    expect(await budget(alice)).toMatchObject({ paused: false, everyone_paused: true });
    expect(await budget(owner)).toMatchObject({ paused: false, everyone_paused: false });
  });

  it("page the owner about the ceiling once when it runs low and once when it stops someone", async () => {
    const heard: string[] = [];
    const ceilingWatch = { warnAt: 0.8, onCapNear: async () => void heard.push("near"), onCapReached: async () => void heard.push("reached") };
    const limit = personSpendLimit(budgetNamespace(), [{ budget: "u-aaaaaaaa", capUsd: 100 }, { budget: SIGNED_IN_BUDGET, capUsd: 1, watch: ceilingWatch }]);
    for (let i = 0; i < 14; i++) await limit.take(0.1);
    expect(heard).toEqual(["near", "reached"]);
  });

  it("are in the budget headers a person's key gets", async () => {
    const env = paidEnv({ PERSON_DAILY_BUDGET_USD: "0.5" });
    const alice = await keyOf(env, ALICE);
    slowSearches(0);
    const answer = await search(env, alice.key, 1);
    expect([...answer.headers].filter(([h]) => h.startsWith("x-mcpy-budget")).map(([, v]) => v)).toContain("0.5");
  });
});
