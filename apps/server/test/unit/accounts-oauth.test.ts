/** An MCP client signing a person in: discovery, registration, sign-in, consent, tokens, and taking it back. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../../src/env.js";
import { ALICE, approveNow, Browser, OWNER, pkce, signedIn, siteEnv, stubGithub } from "./accounts-harness.js";
import { BASE, call, INITIALIZE, rpc } from "./harness.js";

const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const RESOURCE = `${BASE}/mcp`;

beforeEach(() => void stubGithub());
afterEach(() => void vi.unstubAllGlobals());

interface Tokens {
  access_token: string;
  refresh_token: string;
  scope: string;
  expires_in: number;
}

async function register(env: Env, redirect = REDIRECT, name = "Claude"): Promise<string> {
  const response = await call("/api/auth/oauth2/register", { key: null, env, body: { client_name: name, redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", scope: "mcp offline_access" } });
  expect(response.status, await response.clone().text()).toBeLessThan(300);
  return ((await response.json()) as { client_id: string }).client_id;
}

const authorizePath = (clientId: string, challenge: string, extra: Record<string, string> = {}) =>
  `/api/auth/oauth2/authorize?${new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, scope: "mcp offline_access", state: "s1", code_challenge: challenge, code_challenge_method: "S256", resource: RESOURCE, ...extra })}`;

const location = (response: Response) => new URL(response.headers.get("Location") ?? "", BASE);

async function token(env: Env, form: Record<string, string>): Promise<{ status: number; body: Tokens & { error?: string } }> {
  const response = await call("/api/auth/oauth2/token", { key: null, env, body: new URLSearchParams(form).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } }).catch((e: Error) => Promise.reject(e));
  return { status: response.status, body: (await response.json()) as Tokens };
}

/** The whole flow for someone already signed in; returns the app's tokens. */
async function connect(env: Env, browser: Browser, options: { name?: string; resource?: string } = {}) {
  const clientId = await register(env, REDIRECT, options.name);
  const { verifier, challenge } = pkce();
  const asked = await browser.request(authorizePath(clientId, challenge));
  const consent = location(asked);
  expect(consent.pathname).toBe("/consent");
  const answer = await browser.json<{ url?: string; redirect_uri?: string }>("/api/auth/oauth2/consent", { body: { accept: true, oauth_query: consent.search.slice(1) } });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  const back = new URL((answer.body.url ?? answer.body.redirect_uri)!);
  expect(back.origin + back.pathname).toBe(REDIRECT);
  expect(back.searchParams.get("state")).toBe("s1");
  const code = back.searchParams.get("code")!;
  const tokens = await token(env, { grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier, resource: options.resource ?? RESOURCE });
  expect(tokens.status, JSON.stringify(tokens.body)).toBe(200);
  return { clientId, tokens: tokens.body, code, verifier };
}

describe("discovery", () => {
  it("points an unauthenticated MCP client to the sign-in", async () => {
    const env = siteEnv();
    const refused = await call("/mcp", { key: null, env, method: "POST", body: {} });
    expect(refused.status).toBe(401);
    const metadata = /resource_metadata="([^"]+)"/.exec(refused.headers.get("WWW-Authenticate") ?? "")![1]!;
    expect(metadata).toBe(`${BASE}/.well-known/oauth-protected-resource/mcp`);
    const resource = (await (await call(new URL(metadata).pathname, { key: null, env })).json()) as { resource: string; authorization_servers: string[] };
    expect(resource.resource).toBe(RESOURCE);
    const issuer = new URL(resource.authorization_servers[0]!);
    const server = (await (await call(`/.well-known/oauth-authorization-server${issuer.pathname === "/" ? "" : issuer.pathname}`, { key: null, env })).json()) as Record<string, unknown>;
    expect(server).toMatchObject({ issuer: issuer.href.replace(/\/$/, ""), authorization_endpoint: `${BASE}/api/auth/oauth2/authorize`, token_endpoint: `${BASE}/api/auth/oauth2/token`, registration_endpoint: `${BASE}/api/auth/oauth2/register`, code_challenge_methods_supported: ["S256"] });
    expect(server["token_endpoint_auth_methods_supported"]).toContain("none");
  });

  it("offers no sign-in without accounts, on another host, or on /v1", async () => {
    for (const env of [siteEnv({ ACCOUNTS: undefined }), siteEnv({ SITE_URL: "https://other.test" })]) {
      expect((await call("/mcp", { key: null, env, method: "POST", body: {} })).headers.get("WWW-Authenticate")).toBe('Bearer realm="mcpy"');
      expect((await call("/.well-known/oauth-protected-resource", { key: null, env })).status).toBe(404);
      expect((await call("/.well-known/oauth-authorization-server", { key: null, env })).status).toBe(404);
    }
    expect((await call("/v1/search", { key: null, env: siteEnv() })).headers.get("WWW-Authenticate")).toBe('Bearer realm="mcpy"');
  });
});

describe("an MCP client signing a person in", () => {
  it("signs in, asks for consent, and calls the tools as them", async () => {
    const env = siteEnv();
    const alice = await signedIn(env, ALICE);
    const { tokens } = await connect(env, alice, { name: "Claude Code" });
    expect(tokens.access_token).toMatch(/^ota_/);
    expect(tokens.refresh_token).toBeTruthy();
    const options = { env, key: tokens.access_token };
    expect((await rpc("initialize", INITIALIZE, options)).response.status).toBe(200);
    const { message } = await rpc("tools/list", {}, options);
    expect((message.result?.["tools"] as { name: string }[]).map((t) => t.name)).toContain("shopping_fashion");
    // Their usage, under the app's name.
    const usage = await rpc("tools/call", { name: "usage", arguments: {} }, options);
    const me = (await alice.json<{ client: string }>("/api/site/me")).body.client;
    expect((usage.message.result?.["structuredContent"] as { client: string }).client).toBe(me);
    await rpc("tools/call", { name: "web_search", arguments: { query: "x" } }, options);
    expect((await alice.json<{ by_key: { key: string }[] }>("/api/site/analytics")).body.by_key).toMatchObject([{ key: "claude-code" }]);
  });

  it("works for someone whose first visit is the app's own sign-in", async () => {
    const env = siteEnv();
    const clientId = await register(env);
    const { verifier, challenge } = pkce();
    const browser = new Browser(env);
    const login = location(await browser.request(authorizePath(clientId, challenge)));
    expect(login.pathname).toBe("/sign-in");
    const back = await browser.signIn(ALICE, { oauth_query: login.search.slice(1) });
    const consent = location(back);
    expect(consent.pathname, consent.href).toBe("/consent");
    const answer = await browser.json<{ url: string }>("/api/auth/oauth2/consent", { body: { accept: true, oauth_query: consent.search.slice(1) } });
    const code = new URL(answer.body.url).searchParams.get("code")!;
    const { body } = await token(env, { grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier, resource: RESOURCE });
    // Never on the website: the token itself creates the person, who then waits like anyone.
    const waiting = await rpc("tools/list", {}, { env, key: body.access_token });
    expect(waiting.response.status).toBe(403);
    expect(JSON.stringify(waiting.message)).toContain("waiting for approval");
    await approveNow(env, browser);
    expect((await rpc("tools/list", {}, { env, key: body.access_token })).response.status).toBe(200);
  });

  // Review 2026-11-30: someone whose first visit was an app's sign-in was never announced.
  it("alerts the owner to someone first seen through an app, once", async () => {
    const sent = stubGithub([ALICE], () => Response.json({ status: 1 }));
    const env = siteEnv({ PUSHOVER_TOKEN: "t", PUSHOVER_USER: "u" });
    const { tokens } = await connect(env, await signedIn(env, ALICE, false));
    for (let i = 0; i < 2; i++) expect((await rpc("tools/list", {}, { env, key: tokens.access_token })).response.status).toBe(403);
    expect(sent.filter((s) => s.url.includes("pushover") && s.body.includes("wants in"))).toHaveLength(1);
  });

  it("refreshes, and the new token works", async () => {
    const env = siteEnv();
    const { clientId, tokens } = await connect(env, await signedIn(env, ALICE));
    const next = await token(env, { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId, resource: RESOURCE });
    expect(next.status, JSON.stringify(next.body)).toBe(200);
    expect((await rpc("tools/list", {}, { env, key: next.body.access_token })).response.status).toBe(200);
  });

  it("gives no token without consent, with a wrong verifier, or twice for one code", async () => {
    const env = siteEnv();
    const alice = await signedIn(env, ALICE);
    const clientId = await register(env);
    const { challenge } = pkce();
    const consent = location(await alice.request(authorizePath(clientId, challenge)));
    const refused = await alice.json<{ url: string }>("/api/auth/oauth2/consent", { body: { accept: false, oauth_query: consent.search.slice(1) } });
    expect(new URL(refused.body.url).searchParams.get("error")).toBe("access_denied");

    const again = location(await alice.request(authorizePath(clientId, challenge)));
    const accepted = await alice.json<{ url: string }>("/api/auth/oauth2/consent", { body: { accept: true, oauth_query: again.search.slice(1) } });
    const code = new URL(accepted.body.url).searchParams.get("code")!;
    const bad = await token(env, { grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: pkce().verifier, resource: RESOURCE });
    expect(bad.status).toBeGreaterThanOrEqual(400);

    const fresh = siteEnv();
    const done = await connect(fresh, await signedIn(fresh, ALICE));
    const replay = await token(fresh, { grant_type: "authorization_code", code: done.code, redirect_uri: REDIRECT, client_id: done.clientId, code_verifier: done.verifier, resource: RESOURCE });
    expect(replay.status).toBeGreaterThanOrEqual(400);
  });

  it("refuses an unregistered redirect and another resource", async () => {
    const env = siteEnv();
    const alice = await signedIn(env, ALICE);
    const clientId = await register(env);
    const { challenge } = pkce();
    const elsewhere = await alice.request(authorizePath(clientId, challenge, { redirect_uri: "https://evil.example/cb" }));
    expect(elsewhere.headers.get("Location") ?? "").not.toContain("evil.example/cb");
    const other = location(await alice.request(authorizePath(clientId, challenge, { resource: "https://other.example/mcp" })));
    expect(other.pathname).not.toBe("/consent");
  });

  it("never accepts a token on /v1, or after it expires, or for a blocked person", async () => {
    const env = siteEnv();
    const alice = await signedIn(env, ALICE);
    const { tokens } = await connect(env, alice);
    const options = { env, key: tokens.access_token };
    expect((await call("/v1/usage", options)).status).toBe(401);
    const owner = await signedIn(env, OWNER);
    const { client } = (await alice.json<{ client: string }>("/api/site/me")).body;
    await owner.json(`/api/site/admin/people/${client}`, { method: "PATCH", body: { blocked: true } });
    expect((await rpc("tools/list", {}, options)).response.status).toBe(401);
    await owner.json(`/api/site/admin/people/${client}`, { method: "PATCH", body: { blocked: false } });
    expect((await rpc("tools/list", {}, options)).response.status).toBe(200);
    vi.useFakeTimers({ now: Date.now() + 2 * 3_600_000, toFake: ["Date"] });
    try {
      expect((await rpc("tools/list", {}, options)).response.status).toBe(401);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops at once when the person disconnects the app, refresh included", async () => {
    const env = siteEnv();
    const alice = await signedIn(env, ALICE);
    const { clientId, tokens } = await connect(env, alice);
    expect((await alice.json<{ apps: unknown[] }>("/api/site/apps")).body.apps).toMatchObject([{ client_id: clientId, name: "Claude" }]);
    expect((await alice.json(`/api/site/apps/${clientId}`, { method: "DELETE" })).status).toBe(200);
    expect((await rpc("tools/list", {}, { env, key: tokens.access_token })).response.status).toBe(401);
    expect((await token(env, { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId })).status).toBeGreaterThanOrEqual(400);
    expect((await alice.json<{ apps: unknown[] }>("/api/site/apps")).body.apps).toEqual([]);
  });

  it("stores no token or code readable", async () => {
    const env = siteEnv();
    const { tokens, code } = await connect(env, await signedIn(env, ALICE));
    const db = (env.ACCOUNTS as unknown as { sqlite: { prepare(s: string): { all(): unknown[] } } }).sqlite;
    const dump = ["oauthAccessToken", "oauthRefreshToken", "verification", "account"].map((t) => JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all())).join();
    for (const secret of [tokens.access_token.slice(4), tokens.refresh_token, code, "code-alice"]) expect(dump).not.toContain(secret);
  });
});
