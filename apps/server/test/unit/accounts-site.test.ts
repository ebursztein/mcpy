/** The website's API: signing in, the first sign-in, keys, budgets, top-ups and the admin page. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALICE, Browser, OWNER, signedIn, siteEnv, stubGithub } from "./accounts-harness.js";
import { articleUrl, BASE, call } from "./harness.js";

beforeEach(() => void stubGithub());
afterEach(() => void vi.unstubAllGlobals());

interface Me {
  client: string;
  role: string;
  tools: string[];
  budget: { cap_usd: number; spent_usd: number; everyone_paused: boolean };
}

describe("signing in", () => {
  it("creates a user with the default cap, under a name that is not their email", async () => {
    const env = siteEnv();
    const alice = await signedIn(env, ALICE);
    const { status, body } = await alice.json<Me>("/api/site/me");
    expect(status).toBe(200);
    expect(body).toMatchObject({ role: "user", budget: { cap_usd: 0.25, spent_usd: 0, everyone_paused: false }, mcp_url: `${BASE}/mcp` });
    expect(body.client).toMatch(/^u-[0-9a-z]{8}$/);
    expect(body.tools).toContain("web_fetch");
    // The same person, signing in again, is the same client.
    const again = await (await signedIn(env, ALICE)).json<Me>("/api/site/me");
    expect(again.body.client).toBe(body.client);
  });

  it("makes ADMIN_ACCOUNTS admins by account id, and no one else", async () => {
    const env = siteEnv();
    expect((await (await signedIn(env, OWNER)).json<Me>("/api/site/me")).body.role).toBe("admin");
    const alice = await signedIn(env, ALICE);
    expect((await alice.json("/api/site/admin/people")).status).toBe(403);
  });

  it("alerts the owner once, at the first sign-in", async () => {
    const sent = stubGithub([ALICE], () => Response.json({ status: 1 }));
    const env = siteEnv({ PUSHOVER_TOKEN: "t", PUSHOVER_USER: "u" });
    const alice = await signedIn(env, ALICE);
    await alice.json("/api/site/me");
    await alice.json("/api/site/me");
    const pushes = sent.filter((s) => s.url.includes("pushover"));
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.body).toContain("github:101");
  });

  // Review 2026-11-30: an unverified account could take an email first and lock its owner out.
  it("creates no one from an unverified email, and leaves the email to its owner", async () => {
    const squatter = { ...ALICE, id: 666, login: "squatter", unverified: true };
    stubGithub([squatter, ALICE]);
    const env = siteEnv();
    const refused = await new Browser(env).signIn(squatter);
    expect(refused.headers.get("Location")).toContain("error=");
    expect((await (await signedIn(env, ALICE)).json<Me>("/api/site/me")).status).toBe(200);
  });

  it("offers only the providers with credentials, to anyone", async () => {
    expect(await new Browser(siteEnv()).json("/api/site/config")).toEqual({ status: 200, body: { providers: ["github"] } });
  });

  it("answers 401 without a session, and 404 on another host or without accounts", async () => {
    expect((await new Browser(siteEnv()).json("/api/site/me")).status).toBe(401);
    expect((await new Browser(siteEnv({ SITE_URL: "https://other.test" })).json("/api/site/config")).status).toBe(404);
    expect((await new Browser(siteEnv({ ACCOUNTS: undefined })).json("/api/site/config")).status).toBe(404);
    expect((await new Browser(siteEnv({ AUTH_SECRET: undefined })).json("/api/auth/get-session")).status).toBe(404);
  });

  it("refuses a change from another origin, or with none stated", async () => {
    const alice = await signedIn(siteEnv(), ALICE);
    for (const Origin of ["https://evil.example", ""]) {
      const { status } = await alice.json("/api/site/keys", { body: { label: "x" }, headers: { Origin } });
      expect(status, Origin).toBe(403);
    }
  });

  it("never takes a session on /v1 or /mcp", async () => {
    const alice = await signedIn(siteEnv(), ALICE);
    expect((await alice.request(`/v1/fetch?url=${encodeURIComponent(articleUrl())}`)).status).toBe(401);
    expect((await alice.request("/mcp", { method: "POST", body: {} })).status).toBe(401);
  });

  it("limits sign-in, registration and token requests per address", async () => {
    const keys: string[] = [];
    const env = siteEnv({ AUTH_LIMITER: { limit: async ({ key }: { key: string }) => (keys.push(key), { success: false }) } });
    for (const path of ["/api/auth/sign-in/social", "/api/auth/oauth2/register", "/api/auth/oauth2/token"]) {
      expect((await call(path, { key: null, env, body: {}, headers: { "cf-connecting-ip": "203.0.113.9" } })).status).toBe(429);
    }
    expect(keys).toEqual(["/api/auth/sign-in/social:203.0.113.9", "/api/auth/oauth2/register:203.0.113.9", "/api/auth/oauth2/token:203.0.113.9"]);
  });
});

describe("keys", () => {
  it("shows a key once, works as the person, and stops when revoked", async () => {
    const env = siteEnv();
    const alice = await signedIn(env, ALICE);
    const me = (await alice.json<Me>("/api/site/me")).body;
    const made = await alice.json<{ key: string; id: string }>("/api/site/keys", { body: { label: "script" } });
    expect(made.status).toBe(201);
    expect(made.body.key).toMatch(/^otk_/);
    const list = await alice.json<{ keys: Record<string, unknown>[] }>("/api/site/keys");
    expect(list.body.keys).toEqual([{ id: made.body.id, label: "script", start: made.body.key.slice(0, 8), created_at: expect.any(Number), last_used_at: null, cap_usd: null, admin: false, spent_usd: null, calls: 0, cost_usd: 0 }]);
    expect(JSON.stringify((env.ACCOUNTS as unknown as { sqlite: { prepare(s: string): { all(): unknown } } }).sqlite.prepare("SELECT * FROM api_key").all())).not.toContain(made.body.key);

    const used = await call("/v1/usage", { env, key: made.body.key });
    expect(used.status).toBe(200);
    expect(((await used.json()) as { client: string }).client).toBe(me.client);
    expect((await alice.json<{ keys: { last_used_at: number | null }[] }>("/api/site/keys")).body.keys[0]!.last_used_at).toBeGreaterThan(0);

    expect((await alice.json(`/api/site/keys/${made.body.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await call("/v1/usage", { env, key: made.body.key })).status).toBe(401);
  });

  it("refuses a second key with the same label, a bad label, and a 21st key", async () => {
    const alice = await signedIn(siteEnv(), ALICE);
    await alice.json("/api/site/keys", { body: { label: "k0" } });
    expect((await alice.json<{ error: { message: string } }>("/api/site/keys", { body: { label: "k0" } })).body.error.message).toBe("you already have a key named k0");
    expect((await alice.json("/api/site/keys", { body: { label: "Not OK" } })).status).toBe(400);
    for (let i = 1; i < 20; i++) expect((await alice.json("/api/site/keys", { body: { label: `k${i}` } })).status).toBe(201);
    expect((await alice.json<{ error: { message: string } }>("/api/site/keys", { body: { label: "k20" } })).body.error.message).toContain("at most 20 keys");
  });

  it("never lists or revokes another person's", async () => {
    const env = siteEnv();
    const alice = await signedIn(env, ALICE);
    const owner = await signedIn(env, OWNER);
    const made = await alice.json<{ id: string }>("/api/site/keys", { body: { label: "mine" } });
    expect((await owner.json<{ keys: unknown[] }>("/api/site/keys")).body.keys).toEqual([]);
    expect((await owner.json(`/api/site/keys/${made.body.id}`, { method: "DELETE" })).status).toBe(404);
  });

  it("holds a person to their role's tools", async () => {
    const env = siteEnv({ USER_TOOLS: "shopping_fashion,usage" });
    const alice = await signedIn(env, ALICE);
    expect((await alice.json<Me>("/api/site/me")).body.tools).toEqual(["shopping_fashion", "usage"]);
    const { body } = await alice.json<{ key: string }>("/api/site/keys", { body: { label: "k" } });
    expect((await call("/v1/usage", { env, key: body.key })).status).toBe(200);
    expect((await call(`/v1/search?query=x`, { env, key: body.key })).status).toBe(403);
  });
});

describe("usage on the website", () => {
  it("shows a person their own calls by key, even without the usage tool, and no one else's", async () => {
    const env = siteEnv({ USER_TOOLS: "web_fetch" });
    const alice = await signedIn(env, ALICE);
    const owner = await signedIn(env, OWNER);
    const { body } = await alice.json<{ key: string }>("/api/site/keys", { body: { label: "script" } });
    stubGithub([ALICE, OWNER], () => new Response("<html><head><title>t</title></head><body><article><p>" + "Words and words. ".repeat(60) + "</p></article></body></html>", { headers: { "content-type": "text/html" } }));
    for (let i = 0; i < 3; i++) await call(`/v1/fetch?url=${encodeURIComponent(articleUrl())}`, { env, key: body.key });
    const view = await alice.json<{ totals: { calls: number }; by_key: { key: string; calls: number }[]; by_time_tool: { bar: string; part: string; calls: number }[]; top_sites: { key: string }[] }>("/api/site/analytics?days=1");
    expect(view.body.totals.calls).toBe(3);
    expect(view.body.by_key).toMatchObject([{ key: "script", calls: 3 }]);
    expect(view.body.by_time_tool).toMatchObject([{ part: "fetch", calls: 3 }]);
    expect(view.body.by_time_tool[0]!.bar).toMatch(/T\d\d:00:00Z$/);
    expect(view.body.top_sites[0]!.key).toBe("news.example.org");

    const first = await alice.json<{ calls: { query: string }[]; more: boolean; next_before: number }>("/api/site/log?limit=2");
    expect(first.body).toMatchObject({ more: true, next_before: expect.any(Number) });
    const rest = await alice.json<{ calls: { query: string }[]; more: boolean }>(`/api/site/log?limit=2&before=${first.body.next_before}`);
    expect(rest.body.calls).toHaveLength(1);
    expect(rest.body.more).toBe(false);
    expect(new Set([...first.body.calls, ...rest.body.calls].map((c) => c.query)).size).toBe(3);
    expect((await alice.json<{ calls: unknown[] }>("/api/site/log?key_label=other")).body.calls).toEqual([]);

    expect((await alice.json("/api/site/analytics?client=alice")).status).toBe(403);
    const me = (await alice.json<Me>("/api/site/me")).body.client;
    expect((await owner.json<{ totals: { calls: number } }>(`/api/site/analytics?client=${me}`)).body.totals.calls).toBe(3);
  });
});

describe("top-ups and the admin page", () => {
  it("takes one open request, and approving it raises the cap", async () => {
    const sent = stubGithub([ALICE, OWNER], () => Response.json({ status: 1 }));
    const env = siteEnv({ PUSHOVER_TOKEN: "t", PUSHOVER_USER: "u" });
    const alice = await signedIn(env, ALICE);
    const owner = await signedIn(env, OWNER);
    expect((await alice.json("/api/site/topups", { body: { budget_usd: 0.25, note: "same" } })).status).toBe(400);
    expect((await alice.json("/api/site/topups", { body: { budget_usd: 2, note: "shoes" } })).status).toBe(201);
    expect((await alice.json("/api/site/topups", { body: { budget_usd: 3, note: "more shoes" } })).status).toBe(400);
    expect(sent.some((s) => s.url.includes("pushover") && s.body.includes("shoes"))).toBe(true);

    const { topups } = (await owner.json<{ topups: { id: string; client: string }[] }>("/api/site/admin/topups")).body;
    expect(topups).toMatchObject([{ budget_usd: 2, note: "shoes", status: "pending" }]);
    const id = topups[0]!.id;
    expect((await alice.json(`/api/site/admin/topups/${id}`, { body: { status: "approved" } })).status).toBe(403);
    expect((await owner.json(`/api/site/admin/topups/${id}`, { body: { status: "approved" } })).status).toBe(200);
    expect((await owner.json(`/api/site/admin/topups/${id}`, { body: { status: "approved", budget_usd: 50 } })).status).toBe(404);
    expect((await alice.json<Me>("/api/site/me")).body.budget.cap_usd).toBe(2);
    // Answered: they may ask again, and a refusal leaves the cap alone.
    expect((await alice.json("/api/site/topups", { body: { budget_usd: 5, note: "boots" } })).status).toBe(201);
    const second = (await owner.json<{ topups: { id: string }[] }>("/api/site/admin/topups")).body.topups[0]!.id;
    await owner.json(`/api/site/admin/topups/${second}`, { body: { status: "refused" } });
    expect((await alice.json<Me>("/api/site/me")).body.budget.cap_usd).toBe(2);
  });

  // Review 2026-11-30: the list read one budget per person, for up to 1,000 people.
  it("lists people a page at a time, and finds them by name, email or client", async () => {
    const crowd = Array.from({ length: 55 }, (_, i) => ({ id: 1_000 + i, login: `p_${i}`, email: `p${i}@example.org` }));
    stubGithub([...crowd, OWNER]);
    const env = siteEnv();
    for (const p of crowd) await (await signedIn(env, p)).json("/api/site/me");
    const owner = await signedIn(env, OWNER);
    const list = async (q: string) => (await owner.json<{ people: { email: string }[]; total: number }>(`/api/site/admin/people${q}`)).body;
    const [one, two] = [await list(""), await list("?page=2")];
    expect([one.people.length, two.people.length, one.total]).toEqual([50, 6, 56]);
    expect(new Set([...one.people, ...two.people].map((p) => p.email)).size).toBe(56);
    expect((await list("?search=P54@")).people.map((p) => p.email)).toEqual(["p54@example.org"]);
    // "_" is a letter here, not a wildcard.
    expect((await list("?search=p_5")).total).toBe(6);
  });

  it("changes a person's cap, tools and role, and blocks them at once", async () => {
    const env = siteEnv({ USER_TOOLS: "web_fetch,usage" });
    const alice = await signedIn(env, ALICE);
    const owner = await signedIn(env, OWNER);
    const { client } = (await alice.json<Me>("/api/site/me")).body;
    const { key } = (await alice.json<{ key: string }>("/api/site/keys", { body: { label: "k" } })).body;
    const change = (body: unknown, who = client) => owner.json<{ error?: { message: string } }>(`/api/site/admin/people/${who}`, { method: "PATCH", body });

    expect((await change({ cap_usd: 1.5, tools: ["usage"] })).status).toBe(200);
    expect((await alice.json<Me>("/api/site/me")).body).toMatchObject({ tools: ["usage"], budget: { cap_usd: 1.5 } });
    expect((await change({ tools: ["web_search"] })).body.error?.message).toContain("may not have: web_search");
    expect((await change({ cap_usd: null, tools: null })).status).toBe(200);
    expect((await alice.json<Me>("/api/site/me")).body).toMatchObject({ tools: ["web_fetch", "usage"], budget: { cap_usd: 0.25 } });

    const people = (await owner.json<{ people: { client: string; email: string }[] }>("/api/site/admin/people")).body.people;
    expect(people.map((p) => p.email).sort()).toEqual([ALICE.email, OWNER.email]);

    expect((await change({ blocked: true })).status).toBe(200);
    expect((await call("/v1/usage", { env, key })).status).toBe(401);
    expect((await alice.json("/api/site/me")).status).toBe(403);
    expect((await change({ blocked: false })).status).toBe(200);
    expect((await call("/v1/usage", { env, key })).status).toBe(200);

    const self = (await owner.json<Me>("/api/site/me")).body.client;
    expect((await change({ blocked: true }, self)).status).toBe(400);
    expect((await change({ role: "user" }, self)).status).toBe(400);
    expect((await change({}, "u-00000000")).status).toBe(404);
  });
});
