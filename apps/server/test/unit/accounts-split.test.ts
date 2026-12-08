/** Giving one of an admin's keys a user of its own: the key, its limit, today's spending and its history. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spentToday } from "../../src/budget.js";
import type { Env } from "../../src/env.js";
import { analytics } from "../../src/usage/analytics.js";
import { migrate, moveKeyRows, periodStart, readLog, summarize, insertRows } from "../../src/usage/log.js";
import { UsageLogInputSchema, type CallRow } from "../../src/usage/schema.js";
import { ALICE, OWNER, signedIn, siteEnv, stubGithub } from "./accounts-harness.js";
import { call, memorySql } from "./harness.js";

const ELIE = "elie-claude-key-0123456789abc";
const MINE = "deepmine-key-0123456789abcde";
const COST = 0.02;
const web = () => void stubGithub([ALICE, OWNER], () => Response.json({ success: true, data: { web: [{ url: "https://example.org/", title: "t", description: "d" }] } }));
const search = (env: Env, key: string, i: number) => call(`/v1/search?query=q${i}&max_age=0`, { env, key });

beforeEach(web);
afterEach(() => void vi.unstubAllGlobals());

interface Key {
  id: string;
  label: string;
  calls: number;
}
interface Me {
  client: string;
  budget: { cap_usd: number; spent_usd: number };
}
interface PersonView {
  client: string;
  name: string;
  is_app: boolean;
  approved: boolean;
  cap_usd: number;
  spent_usd: number;
  under_ceiling: boolean;
}

async function setUp(vars: Record<string, unknown> = {}) {
  const env = siteEnv({ MCPY_CLIENTS: `elie:${ELIE}:admin,deepmine:${MINE}`, DAILY_BUDGET_USD: "1", CLIENT_DAILY_BUDGETS_USD: "deepmine:0.06", FIRECRAWL_API_KEY: "fc", FIRECRAWL_USD_PER_CREDIT: String(COST / 2), PERSON_CALL_FEE_USD: "0", ...vars });
  const owner = await signedIn(env, OWNER);
  await owner.json("/api/site/admin/server-keys/move", { body: {} });
  const keys = (await owner.json<{ keys: Key[] }>("/api/site/keys")).body.keys;
  const id = (label: string) => keys.find((k) => k.label === label)!.id;
  const me = async () => (await owner.json<Me>("/api/site/me")).body;
  const people = async () => (await owner.json<{ people: PersonView[] }>("/api/site/admin/people")).body.people;
  const split = (keyId: string) => owner.json<{ client: string; label: string }>(`/api/site/admin/keys/${keyId}/split`, { body: {} });
  return { env, owner, id, me, people, split };
}

describe("giving a key its own user", () => {
  it("moves the key, its limit, today's spending and its history, and nothing else", async () => {
    const { env, owner, id, me, people, split } = await setUp();
    await search(env, MINE, 1);
    await search(env, MINE, 2);
    await search(env, ELIE, 3);
    expect((await me()).budget).toMatchObject({ cap_usd: 1.31, spent_usd: 3 * COST });
    const { status, body } = await split(id("deepmine"));
    expect([status, body.label]).toEqual([200, "deepmine"]);
    // The admin keeps their own: spending, budget, calls, keys.
    const after = await me();
    expect(after.budget.cap_usd).toBe(1.25);
    expect(after.budget.spent_usd).toBeCloseTo(COST, 9);
    expect((await owner.json<{ totals: { calls: number } }>("/api/site/analytics")).body.totals.calls).toBe(1);
    expect((await owner.json<{ keys: Key[] }>("/api/site/keys")).body.keys.map((k) => k.label)).toEqual(["elie"]);
    const app = (await people()).find((p) => p.client === body.client)!;
    expect(app).toMatchObject({ name: "deepmine", is_app: true, approved: true, cap_usd: 0.06, under_ceiling: false });
    expect(app.spent_usd).toBeCloseTo(2 * COST, 9);
    expect((await owner.json<{ totals: { calls: number } }>(`/api/site/analytics?client=${body.client}`)).body.totals.calls).toBe(2);
    // The key answers as its new user, with what is left of its limit: one more search, not two.
    expect((await search(env, MINE, 4)).status).toBe(200);
    expect((await search(env, MINE, 5)).status).not.toBe(200);
    expect(await spentToday(env.BUDGET!, body.client)).toBeCloseTo(3 * COST, 9);
    expect((await me()).budget.spent_usd).toBeCloseTo(COST, 9);
    expect((await me()).client).not.toBe(body.client);
  });

  it("asked again, moves what is left and nothing twice", async () => {
    const { env, id, me, people, split } = await setUp();
    await search(env, MINE, 1);
    const first = await split(id("deepmine"));
    const again = await split(id("deepmine"));
    expect(again.body).toEqual(first.body);
    expect((await me()).budget).toMatchObject({ cap_usd: 1.25, spent_usd: 0 });
    expect((await people()).filter((p) => p.is_app)).toHaveLength(1);
    expect((await people()).find((p) => p.is_app)!.spent_usd).toBeCloseTo(COST, 9);
  });

  it("leaves the budget alone for a key that never raised it", async () => {
    const { owner, me, split } = await setUp();
    const { body } = await owner.json<{ id: string }>("/api/site/keys", { body: { label: "made", cap_usd: 1 } });
    expect((await split(body.id)).status).toBe(200);
    expect((await me()).budget.cap_usd).toBe(1.31);
  });

  it("is refused for an admin key, a key with no limit, someone else's key, and anyone but an admin", async () => {
    const { env, owner, id, split } = await setUp();
    expect((await split(id("elie"))).status).toBe(400);
    const open = await owner.json<{ id: string }>("/api/site/keys", { body: { label: "open" } });
    expect((await split(open.body.id)).status).toBe(400);
    const alice = await signedIn(env, ALICE);
    const hers = await alice.json<{ id: string }>("/api/site/keys", { body: { label: "hers", cap_usd: 0.1 } });
    expect((await split(hers.body.id)).status).toBe(404);
    expect((await alice.json(`/api/site/admin/keys/${hers.body.id}/split`, { body: {} })).status).toBe(403);
    expect((await owner.json<{ people: PersonView[] }>("/api/site/admin/people")).body.people.filter((p) => p.is_app)).toEqual([]);
  });

  it("lets an admin block it, and never make it an admin", async () => {
    const { env, owner, id, split } = await setUp();
    const { client } = (await split(id("deepmine"))).body;
    const change = (body: object) => owner.json(`/api/site/admin/people/${client}`, { method: "PATCH", body });
    expect((await change({ role: "admin" })).status).toBe(400);
    expect((await change({ blocked: true })).status).toBe(200);
    expect((await call("/v1/usage", { env, key: MINE })).status).toBe(401);
    expect((await change({ blocked: false, cap_usd: 2 })).status).toBe(200);
    expect((await call("/v1/usage", { env, key: MINE })).status).toBe(200);
  });

  it("pages the owner by the app's name when its budget is reached", async () => {
    const pages: string[] = [];
    const { env, id, split } = await setUp({ PUSHOVER_TOKEN: "t", PUSHOVER_USER: "u" });
    await split(id("deepmine"));
    stubGithub([ALICE, OWNER], (url, init) => {
      if (url.includes("pushover")) pages.push(String(init?.body ?? ""));
      return Response.json({ success: true, data: { web: [{ url: "https://example.org/", title: "t", description: "d" }] } });
    });
    for (let i = 0; i < 4; i++) await search(env, MINE, 20 + i);
    await vi.waitFor(() => expect(pages.join()).toContain("deepmine"));
  });
});

describe("giving a key its own user with an admin key", () => {
  const viaKey = (env: Env, keyId: string, key = ELIE) => call(`/v1/admin/keys/${keyId}/split`, { env, key, body: {} });

  it("does what the website's button does", async () => {
    const { env, id, me, people } = await setUp();
    await search(env, MINE, 1);
    const response = await viaKey(env, id("deepmine"));
    const { client } = (await response.json()) as { client: string };
    expect(response.status).toBe(200);
    expect((await me()).budget).toMatchObject({ cap_usd: 1.25, spent_usd: 0 });
    expect((await people()).find((p) => p.client === client)).toMatchObject({ is_app: true, cap_usd: 0.06, spent_usd: COST });
    expect(((await (await call("/v1/usage", { env, key: MINE })).json()) as { client: string }).client).toBe(client);
    expect((await viaKey(env, id("deepmine"))).status).toBe(200);
  });

  it("is refused for a key that is not an admin's, and for an admin key's own key", async () => {
    const { env, id } = await setUp();
    expect((await viaKey(env, id("deepmine"), MINE)).status).toBe(403);
    expect((await viaKey(env, id("elie"))).status).toBe(400);
  });

  it("is refused for a server key that was never moved into an account", async () => {
    const env = siteEnv({ MCPY_CLIENTS: `elie:${ELIE}:admin,deepmine:${MINE}`, CLIENT_DAILY_BUDGETS_USD: "deepmine:0.06" });
    expect((await viaKey(env, "anything")).status).toBe(403);
  });
});

describe("moving one key's rows", () => {
  const NOW = Date.parse("2026-11-30T15:30:00Z");
  const row = (i: number, client: string, label?: string): CallRow => ({ time: new Date(NOW - i * 1_000).toISOString(), client, ...(label ? { key_label: label } : {}), call_id: `c${i}`, tool: "fetch", domain: "a.example", args: {}, status: "ok", cache_hit: false, duration_ms: 10, cost_usd: 0.01 });

  it("keeps the totals and the log in step, and the other keys in place", () => {
    const sql = memorySql();
    migrate(sql);
    for (const r of [row(1, "me", "app"), row(2, "me", "app"), row(3, "me", "other"), row(4, "me"), row(5, "you", "app")]) insertRows(sql, [r], NOW);
    moveKeyRows(sql, "me", "app", "u-app");
    for (const [client, n] of [["me", 2], ["u-app", 2], ["you", 1]] as const) {
      expect(analytics(sql, client, { days: 7 }, NOW).totals.calls).toBe(n);
      expect(summarize(sql, client, periodStart(NOW, 7)).totals.calls).toBe(n);
      expect(readLog(sql, client, UsageLogInputSchema.parse({ days: 7 }), NOW).calls).toHaveLength(n);
    }
    // A call logged late under the old name follows when asked again.
    insertRows(sql, [row(6, "me", "app")], NOW);
    moveKeyRows(sql, "me", "app", "u-app");
    moveKeyRows(sql, "me", "app", "u-app");
    expect(analytics(sql, "u-app", { days: 7 }, NOW).totals.calls).toBe(3);
  });
});
