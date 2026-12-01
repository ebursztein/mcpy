/** Moving the server's keys into an admin's account: same key values, caps, roles and history. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spentToday } from "../../src/budget.js";
import type { Env } from "../../src/env.js";
import { ALICE, OWNER, signedIn, siteEnv, stubGithub } from "./accounts-harness.js";
import { articleUrl, budgetNamespace, call } from "./harness.js";

const ELIE = "elie-claude-key-0123456789abc";
const CARDY = "cardy-key-0123456789abcdefgh";
const FRIEND = "friend-key-0123456789abcdefg";
const CLIENTS = `elie/claude:${ELIE}:admin,cardy:${CARDY},friend:${FRIEND}:web_fetch+usage`;
const COST = 0.02;

beforeEach(() => void stubGithub());
afterEach(() => void vi.unstubAllGlobals());

interface Key {
  id: string;
  label: string;
  admin: boolean;
  cap_usd: number | null;
  spent_usd: number | null;
}
const serverEnv = (vars: Record<string, unknown> = {}) => siteEnv({ MCPY_CLIENTS: CLIENTS, DAILY_BUDGET_USD: "1", CLIENT_DAILY_BUDGETS_USD: "cardy:0.05", ...vars });

const ARTICLE = "<html><head><title>t</title></head><body><article><p>" + "Words and words. ".repeat(60) + "</p></article></body></html>";
const web = () => void stubGithub([ALICE, OWNER], (url) => (url.includes("firecrawl") ? Response.json({ success: true, data: { web: [{ url: "https://example.org/", title: "t", description: "d" }] } }) : new Response(ARTICLE, { headers: { "content-type": "text/html" } })));
const fetchOne = (env: Env, key: string) => call(`/v1/fetch?url=${encodeURIComponent(articleUrl())}`, { env, key });
const search = (env: Env, key: string, i: number) => call(`/v1/search?query=q${i}&max_age=0`, { env, key });

async function moved(env: Env) {
  const owner = await signedIn(env, OWNER);
  const { body } = await owner.json<{ moved: string[] }>("/api/site/admin/server-keys/move", { body: {} });
  const { client } = (await owner.json<{ client: string }>("/api/site/me")).body;
  return { owner, client, moved: body.moved, keys: (await owner.json<{ keys: Key[] }>("/api/site/keys")).body.keys };
}

describe("moving the server's keys", () => {
  it("shows them to an admin, never the keys themselves, and to no one else", async () => {
    const env = serverEnv();
    const owner = await signedIn(env, OWNER);
    const { body } = await owner.json("/api/site/admin/server-keys");
    expect(body).toEqual({
      keys: [
        { client: "elie", label: "elie-claude", admin: true, cap_usd: 1, moved: false },
        { client: "cardy", label: "cardy", admin: false, cap_usd: 0.05, moved: false },
        { client: "friend", label: "friend", admin: false, cap_usd: 1, moved: false },
      ],
    });
    const alice = await signedIn(env, ALICE);
    expect((await alice.json("/api/site/admin/server-keys")).status).toBe(403);
    expect((await alice.json("/api/site/admin/server-keys/move", { body: {} })).status).toBe(403);
  });

  it("keeps each key's value, cap, role and tools, under the admin's account", async () => {
    const env = serverEnv();
    web();
    const { owner, client, moved: labels, keys } = await moved(env);
    expect(labels).toEqual(["elie-claude", "cardy", "friend"]);
    expect(keys.map((k) => [k.label, k.admin, k.cap_usd]).sort()).toEqual([["cardy", false, 0.05], ["elie-claude", true, 1], ["friend", false, 1]]);
    for (const key of [ELIE, CARDY, FRIEND]) expect(((await (await call("/v1/usage", { env, key })).json()) as { client: string }).client).toBe(client);
    // Roles and tools as they were.
    expect((await call("/v1/admin/providers", { env, key: ELIE })).status).toBe(200);
    expect((await call("/v1/admin/providers", { env, key: CARDY })).status).toBe(403);
    expect((await call("/v1/usage?client=*", { env, key: CARDY })).status).toBe(403);
    expect((await call("/v1/search?query=x", { env, key: FRIEND })).status).toBe(403);
    expect((await fetchOne(env, FRIEND)).status).toBe(200);
    // Their own $0.25 and what the keys could spend.
    expect((await owner.json<{ budget: { cap_usd: number } }>("/api/site/me")).body.budget.cap_usd).toBe(2.3);
  });

  it("holds each key to its own cap, and leaves the others theirs", async () => {
    const env = serverEnv({ FIRECRAWL_API_KEY: "fc", FIRECRAWL_USD_PER_CREDIT: String(COST / 2) });
    web();
    const { owner, client } = await moved(env);
    web();
    const answers: number[] = [];
    for (let i = 0; i < 4; i++) answers.push((await search(env, CARDY, i)).status);
    expect(answers.filter((s) => s === 200)).toHaveLength(2);
    const last = await search(env, CARDY, 9);
    expect([...last.headers].filter(([h]) => h.startsWith("x-mcpy-budget")).map(([, v]) => v)).toContain("0.05");
    expect((await search(env, ELIE, 5)).status).toBe(200);
    expect(await spentToday(env.BUDGET!, client)).toBeCloseTo(3 * COST, 9);
    const cardy = (await owner.json<{ keys: Key[] }>("/api/site/keys")).body.keys.find((k) => k.label === "cardy")!;
    expect(cardy.spent_usd).toBeCloseTo(2 * COST, 9);
    // A raised limit applies at once.
    expect((await owner.json(`/api/site/keys/${cardy.id}`, { method: "PATCH", body: { cap_usd: 1 } })).status).toBe(200);
    expect((await search(env, CARDY, 10)).status).toBe(200);
  });

  it("brings their history, each under its key's name", async () => {
    const env = serverEnv();
    web();
    await fetchOne(env, ELIE);
    await fetchOne(env, CARDY);
    await fetchOne(env, CARDY);
    const { owner } = await moved(env);
    web();
    await fetchOne(env, CARDY);
    const { by_key, totals } = (await owner.json<{ by_key: { key: string; calls: number }[]; totals: { calls: number } }>("/api/site/analytics")).body;
    expect(totals.calls).toBe(4);
    expect(Object.fromEntries(by_key.map((k) => [k.key, k.calls]))).toEqual({ "elie-claude": 1, cardy: 3 });
    // The key list says the same, and friend, which has no history, was never used.
    const keys = (await owner.json<{ keys: (Key & { calls: number; start: string; last_used_at: number | null })[] }>("/api/site/keys")).body.keys;
    expect(keys.map((k) => [k.label, k.calls, k.last_used_at !== null, k.start]).sort()).toEqual([["cardy", 3, true, "card"], ["elie-claude", 1, true, "elie"], ["friend", 0, false, "frie"]]);
  });

  it("gives a key moved before they were kept its first characters", async () => {
    const env = serverEnv();
    const { owner } = await moved(env);
    await env.ACCOUNTS!.prepare("UPDATE api_key SET start = ''").run();
    expect((await owner.json<{ keys: { start: string }[] }>("/api/site/keys")).body.keys.map((k) => k.start).sort()).toEqual(["card", "elie", "frie"]);
  });

  it("moves nothing twice, and nothing is left to show", async () => {
    const env = serverEnv();
    const { owner } = await moved(env);
    expect((await owner.json<{ moved: string[] }>("/api/site/admin/server-keys/move", { body: {} })).body.moved).toEqual([]);
    expect((await owner.json<{ budget: { cap_usd: number } }>("/api/site/me")).body.budget.cap_usd).toBe(2.3);
    expect((await owner.json<{ keys: { moved: boolean }[] }>("/api/site/admin/server-keys")).body.keys.every((k) => k.moved)).toBe(true);
    expect((await owner.json<{ configured_clients: string[] }>("/api/site/admin/people")).body.configured_clients).toEqual([]);
  });

  it("revokes a moved key for good, though MCPY_CLIENTS still holds it", async () => {
    const env = serverEnv();
    const { owner, keys } = await moved(env);
    const cardy = keys.find((k) => k.label === "cardy")!;
    expect((await owner.json(`/api/site/keys/${cardy.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await call("/v1/usage", { env, key: CARDY })).status).toBe(401);
    expect((await owner.json<{ keys: Key[] }>("/api/site/keys")).body.keys.map((k) => k.label)).not.toContain("cardy");
    expect((await owner.json<{ moved: string[] }>("/api/site/admin/server-keys/move", { body: {} })).body.moved).toEqual([]);
    expect((await owner.json(`/api/site/keys/${cardy.id}`, { method: "DELETE" })).status).toBe(404);
    expect((await owner.json("/api/site/keys", { body: { label: "cardy" } })).status).toBe(201);
  });

  it("gives up a key's admin power when its person is no longer an admin", async () => {
    const env = serverEnv();
    await moved(env);
    expect((await call("/v1/admin/providers", { env: { ...env, ADMIN_ACCOUNTS: "github:999" }, key: ELIE })).status).toBe(403);
  });
});

describe("the server's own keys", () => {
  it("work as before when they were not moved", async () => {
    const env = serverEnv();
    expect(((await (await call("/v1/usage", { env, key: CARDY })).json()) as { client: string }).client).toBe("cardy");
  });

  it("still work, moved or not, when the accounts database is down", async () => {
    const env = serverEnv();
    await moved(env);
    const down = { ...env, ACCOUNTS: { prepare: () => { throw new Error("D1 is down"); } } as unknown as D1Database, BUDGET: budgetNamespace() };
    expect(((await (await call("/v1/usage", { env: down, key: CARDY })).json()) as { client: string }).client).toBe("cardy");
    expect((await call("/v1/usage", { env: down, key: "otk_not-a-key-of-anyones-000000" })).status).toBe(500);
  });

  it("each keep a rate limit of their own once moved", async () => {
    const env = serverEnv();
    const { client, keys } = await moved(env);
    const seen: string[] = [];
    const limited = { ...env, RATE_LIMITER: { limit: async ({ key }: { key: string }) => (seen.push(key), { success: true }) } };
    for (const key of [ELIE, CARDY]) await call("/v1/usage", { env: limited, key });
    expect(seen).toEqual(["elie-claude", "cardy"].map((l) => `${client}/${keys.find((k) => k.label === l)!.id}`));
  });
});
