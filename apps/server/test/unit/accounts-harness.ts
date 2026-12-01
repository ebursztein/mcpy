/** Signs people in against a fake GitHub and drives the website's API and the MCP OAuth flow as a browser would. */

import { createHash, randomBytes } from "node:crypto";
import { vi } from "vitest";
import type { Env } from "../../src/env.js";
import { accountsDb } from "./d1.js";
import { BASE, budgetNamespace, call, makeEnv, usageNamespace, type CallOptions } from "./harness.js";

export interface FakePerson {
  id: number;
  login: string;
  email: string;
  /** GitHub has not verified the email. */
  unverified?: boolean;
}
export const ALICE: FakePerson = { id: 101, login: "alice", email: "alice@example.org" };
export const OWNER: FakePerson = { id: 7, login: "owner", email: "owner@example.org" };

export function siteEnv(vars: Record<string, unknown> = {}): Env {
  return makeEnv({
    ACCOUNTS: accountsDb(),
    BUDGET: budgetNamespace(),
    USAGE: usageNamespace(),
    SITE_URL: BASE,
    AUTH_SECRET: "test-secret-0123456789-0123456789-abc",
    GITHUB_CLIENT_ID: "gh-id",
    GITHUB_CLIENT_SECRET: "gh-secret",
    ADMIN_ACCOUNTS: `github:${OWNER.id}`,
    ...vars,
  });
}

/** GitHub's token and user endpoints answering for whoever's code is redeemed; anything else as `rest` says. */
export function stubGithub(people: FakePerson[] = [ALICE, OWNER], rest: (url: string, init?: RequestInit) => Response = () => new Response("not found", { status: 404 })) {
  const sent: { url: string; body: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const body = request.method === "POST" ? await request.clone().text() : "";
      sent.push({ url: request.url, body });
      if (request.url === "https://github.com/login/oauth/access_token") return Response.json({ access_token: new URLSearchParams(body).get("code"), token_type: "bearer", scope: "read:user,user:email" });
      const who = people.find((p) => request.headers.get("authorization")?.endsWith(`code-${p.login}`));
      if (who && request.url === "https://api.github.com/user") return Response.json({ id: who.id, login: who.login, name: who.login, email: who.email, avatar_url: "https://avatars.example.org/a.png" });
      if (who && request.url === "https://api.github.com/user/emails") return Response.json([{ email: who.email, primary: true, verified: !who.unverified, visibility: "public" }]);
      return rest(request.url, init);
    }),
  );
  return sent;
}

const cookieJar = (response: Response, jar: Map<string, string>) => {
  for (const line of response.headers.getSetCookie()) {
    const [pair = ""] = line.split(";");
    const at = pair.indexOf("=");
    if (/max-age=0/i.test(line)) jar.delete(pair.slice(0, at));
    else jar.set(pair.slice(0, at), pair.slice(at + 1));
  }
};
export const cookies = (jar: Map<string, string>) => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");

export class Browser {
  readonly jar = new Map<string, string>();
  constructor(readonly env: Env) {}

  async request(path: string, options: CallOptions = {}): Promise<Response> {
    const response = await call(path, { key: null, env: this.env, ...options, headers: { ...(this.jar.size ? { Cookie: cookies(this.jar) } : {}), Origin: BASE, ...options.headers } });
    cookieJar(response, this.jar);
    return response;
  }

  async json<T = Record<string, unknown>>(path: string, options: CallOptions = {}): Promise<{ status: number; body: T }> {
    const response = await this.request(path, options);
    return { status: response.status, body: (await response.json()) as T };
  }

  /** Where GitHub sends the person back to, having signed them in. */
  async signIn(who: FakePerson, extra: Record<string, unknown> = {}): Promise<Response> {
    const start = await this.json<{ url: string }>("/api/auth/sign-in/social", { body: { provider: "github", callbackURL: "/", ...extra } });
    if (start.status !== 200) throw new Error(`sign-in did not start: ${JSON.stringify(start)}`);
    const state = new URL(start.body.url).searchParams.get("state")!;
    return this.request(`/api/auth/callback/github?code=code-${who.login}&state=${encodeURIComponent(state)}`, { headers: { Accept: "text/html", "Sec-Fetch-Mode": "navigate" } });
  }
}

export async function signedIn(env: Env, who: FakePerson, approve = true): Promise<Browser> {
  const browser = new Browser(env);
  const back = await browser.signIn(who);
  if (back.status !== 302) throw new Error(`sign-in answered ${back.status}: ${await back.text()}`);
  if (approve) await approveNow(env, browser);
  return browser;
}

/** As if an admin had approved whoever the browser is signed in as. */
export async function approveNow(env: Env, browser: Browser): Promise<void> {
  const { client } = (await browser.json<{ client: string }>("/api/site/me")).body;
  await env.ACCOUNTS!.prepare("UPDATE person SET approved_at = 1 WHERE client_name = ?").bind(client).run();
}

export const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};
