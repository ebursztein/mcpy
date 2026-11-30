/** Accounts, piece by piece: the migrations, spending limits, Apple's secret, settings. */

import { generateKeyPairSync, verify } from "node:crypto";
import { readdirSync } from "node:fs";
import { getMigrations } from "better-auth/db/migration";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appleClientSecret } from "../../src/accounts/apple.js";
import { createAuth } from "../../src/accounts/auth.js";
import { accountsConfig, signInProviders } from "../../src/accounts/config.js";
import { randomId } from "../../src/accounts/hash.js";
import { appLabel } from "../../src/accounts/resolve.js";
import { personSpendLimit, SIGNED_IN_BUDGET } from "../../src/accounts/spending.js";
import { spentToday } from "../../src/budget.js";
import { parseClients } from "../../src/clients.js";
import { loadEnv, type Env } from "../../src/env.js";
import { ALICE, OWNER, signedIn, siteEnv, stubGithub } from "./accounts-harness.js";
import { accountsDb, MIGRATIONS } from "./d1.js";
import { budgetNamespace, call, makeEnv } from "./harness.js";

afterEach(() => void vi.unstubAllGlobals());

describe("migrations", () => {
  it("create everything the installed Better Auth needs", async () => {
    const auth = await createAuth(accountsDb(), accountsConfig(loadEnv(siteEnv()))!);
    const plan = await getMigrations(auth.options as never);
    expect({ create: plan.toBeCreated.map((t) => t.table), add: plan.toBeAdded.map((t) => `${t.table}: ${Object.keys(t.fields).join()}`), indexes: plan.toBeAddedIndexes.map((i) => i.name), problems: plan.schemaProblems }).toEqual({ create: [], add: [], indexes: [], problems: [] });
  });

  it("are numbered in order, with no number used twice", () => {
    const numbers = readdirSync(MIGRATIONS).sort().map((f) => Number(f.slice(0, 4)));
    expect(numbers).toEqual(numbers.map((_, i) => i + 1));
  });

  it("delete a person's rows with their account", async () => {
    stubGithub();
    const env = siteEnv();
    const alice = await signedIn(env, ALICE);
    await alice.json("/api/site/keys", { body: { label: "k" } });
    await alice.json("/api/site/topups", { body: { budget_usd: 1, note: "n" } });
    const { sqlite } = env.ACCOUNTS as unknown as ReturnType<typeof accountsDb>;
    sqlite.exec("PRAGMA foreign_keys = ON; DELETE FROM user");
    for (const table of ["person", "api_key", "top_up", "account", "session"]) expect(sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get(), table).toEqual({ n: 0 });
  });
});

describe("what signed-in people may spend", () => {
  it("stops a person at their cap and leaves others", async () => {
    const ns = budgetNamespace();
    const alice = personSpendLimit(ns, { name: "u-aaaaaaaa", capUsd: 0.25, ceilingUsd: 5 });
    const bob = personSpendLimit(ns, { name: "u-bbbbbbbb", capUsd: 0.25, ceilingUsd: 5 });
    await alice.record(0.3);
    expect([await alice.allows(), await bob.allows()]).toEqual([false, true]);
  });

  it("stops everyone at the ceiling but an admin, and counts each spend once", async () => {
    const ns = budgetNamespace();
    const people = Array.from({ length: 30 }, (_, i) => personSpendLimit(ns, { name: `u-0000000${i}`, capUsd: 0.25, ceilingUsd: 5 }));
    for (const p of people) if (await p.allows()) await p.record(0.2);
    expect(await spentToday(ns, SIGNED_IN_BUDGET)).toBeCloseTo(5, 5);
    expect(await people[29]!.allows()).toBe(false);
    expect(await personSpendLimit(ns, { name: "u-owner000", capUsd: 1 }).allows()).toBe(true);
  });

  it("spends nothing paid when there is nowhere to count it", async () => {
    expect(await personSpendLimit(undefined, { name: "u-aaaaaaaa", capUsd: 10 }).allows()).toBe(false);
  });

  it("shows paid sources paused for everyone at the ceiling, except to an admin", async () => {
    stubGithub();
    const env = siteEnv();
    const [alice, owner] = [await signedIn(env, ALICE), await signedIn(env, OWNER)];
    await personSpendLimit(env.BUDGET, { name: "u-someone0", capUsd: 9, ceilingUsd: 5 }).record(5);
    const paused = async (who: typeof alice) => (await who.json<{ budget: { everyone_paused: boolean } }>("/api/site/me")).body.budget.everyone_paused;
    expect([await paused(alice), await paused(owner)]).toEqual([true, false]);
  });

  it("is in the budget headers a person's key gets", async () => {
    stubGithub();
    const env = siteEnv({ PERSON_DAILY_BUDGET_USD: "0.5" });
    const alice = await signedIn(env, ALICE);
    const { key } = (await alice.json<{ key: string }>("/api/site/keys", { body: { label: "k" } })).body;
    const response = await call("/v1/search", { env, key });
    expect(response.headers.get("X-Mcpy-Budget-Limit-Usd") ?? [...response.headers.keys()].filter((h) => /budget/i.test(h)).map((h) => response.headers.get(h)).join()).toContain("0.5");
  });
});

describe("Apple's client secret", () => {
  it("is a JWT Apple can check with the key's public half, from a .p8 pasted on one line too", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
    for (const text of [pem, pem.replace(/\n/g, "\\n")]) {
      const jwt = await appleClientSecret({ servicesId: "app.omni", teamId: "TEAM", keyId: "KID", privateKey: text }, 1_700_000_000_000);
      const [head = "", body = "", signature = ""] = jwt.split(".");
      expect(JSON.parse(Buffer.from(head, "base64url").toString())).toEqual({ alg: "ES256", kid: "KID" });
      expect(JSON.parse(Buffer.from(body, "base64url").toString())).toEqual({ iss: "TEAM", iat: 1_700_000_000, exp: 1_700_086_400, aud: "https://appleid.apple.com", sub: "app.omni" });
      expect(verify("sha256", Buffer.from(`${head}.${body}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))).toBe(true);
    }
  });

  it("starts a sign-in at Apple and at Google when they are set up", async () => {
    stubGithub();
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const env = siteEnv({ GOOGLE_CLIENT_ID: "g", GOOGLE_CLIENT_SECRET: "s", APPLE_SERVICES_ID: "app.omni", APPLE_TEAM_ID: "T", APPLE_KEY_ID: "K", APPLE_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }) });
    expect(signInProviders(loadEnv(env))).toEqual(["github", "google", "apple"]);
    for (const [provider, host] of [["apple", "appleid.apple.com"], ["google", "accounts.google.com"]]) {
      const response = await call("/api/auth/sign-in/social", { key: null, env, body: { provider, callbackURL: "/" }, headers: { Origin: "https://mcpy.test" } });
      const url = new URL(((await response.json()) as { url: string }).url);
      expect(url.host).toBe(host);
      expect(url.searchParams.get("redirect_uri")).toBe(`https://mcpy.test/api/auth/callback/${provider}`);
    }
  });
});

describe("settings", () => {
  it("keep people's names out of MCPY_CLIENTS", () => {
    expect(() => parseClients("u-1a2b3c4d:user-key-0123456789abcdef")).toThrow(/MCPY_CLIENTS entry 1 is invalid/);
    expect(parseClients("u-1:user-key-0123456789abcdef")[0]?.name).toBe("u-1");
  });

  it("refuse a site url with a path, a short secret and an admin without a provider", () => {
    const bad = (vars: Partial<Env>) => () => loadEnv(makeEnv(vars));
    expect(bad({ SITE_URL: "https://x.test/app" })).toThrow(/SITE_URL/);
    expect(bad({ AUTH_SECRET: "short" })).toThrow(/AUTH_SECRET/);
    expect(bad({ ADMIN_ACCOUNTS: "owner@example.org" })).toThrow(/ADMIN_ACCOUNTS/);
    expect(loadEnv(makeEnv({ SITE_URL: "https://x.test/" })).SITE_URL).toBe("https://x.test");
  });

  it("turn an app's name into a usage label", () => {
    expect(["Claude Code", "ChatGPT", "  ", "MCP CLI (v2)!", "é".repeat(100)].map(appLabel)).toEqual(["claude-code", "chatgpt", "app", "mcp-cli-v2", "app"]);
  });

  it("make ids of the length asked, all in the alphabet", () => {
    for (let i = 0; i < 200; i++) expect(randomId(8)).toMatch(/^[0-9a-hjkmnp-tv-z]{8}$/);
  });
});
