/** Anyone may sign in; nothing works until an admin lets them in, with the budget and tools the admin gives them. */

import { ToolName } from "mcpy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALICE, OWNER, signedIn, siteEnv, stubGithub } from "./accounts-harness.js";
import { call } from "./harness.js";

beforeEach(() => void stubGithub());
afterEach(() => void vi.unstubAllGlobals());

interface Me {
  client: string;
  approved: boolean;
  emails: boolean;
  tools: string[];
  budget: { cap_usd: number };
}
type Who = Awaited<ReturnType<typeof signedIn>>;
const me = async (who: Who) => (await who.json<Me>("/api/site/me")).body;
const change = (owner: Who, client: string, body: unknown) => owner.json<{ emailed: boolean }>(`/api/site/admin/people/${client}`, { method: "PATCH", body });

describe("someone new", () => {
  it("sees only that they are waiting", async () => {
    const env = siteEnv();
    const alice = await signedIn(env, ALICE, false);
    expect(await me(alice)).toMatchObject({ approved: false, emails: false });
    for (const path of ["/api/site/keys", "/api/site/analytics", "/api/site/log", "/api/site/apps", "/api/site/topups"]) expect((await alice.json(path)).status, path).toBe(403);
    for (const [path, body] of [["/api/site/keys", { label: "k" }], ["/api/site/topups", { budget_usd: 5, note: "x" }]] as const) expect((await alice.json(path, { body })).status, path).toBe(403);
  });

  it("waits at the top of the admin's list, and works with what the admin gives them", async () => {
    const env = siteEnv();
    const alice = await signedIn(env, ALICE, false);
    const { client } = await me(alice);
    const owner = await signedIn(env, OWNER);
    const { people } = (await owner.json<{ people: { client: string; approved: boolean }[] }>("/api/site/admin/people")).body;
    expect(people[0]).toMatchObject({ client, approved: false });
    expect((await change(owner, client, { approved: true, cap_usd: 1.5, tools: ["web_fetch", "usage"] })).status).toBe(200);
    expect(await me(alice)).toMatchObject({ approved: true, tools: ["web_fetch", "usage"], budget: { cap_usd: 1.5 } });
    const { key } = (await alice.json<{ key: string }>("/api/site/keys", { body: { label: "k" } })).body;
    expect((await call("/v1/usage", { env, key })).status).toBe(200);
    expect((await call("/v1/search?query=x", { env, key })).status).toBe(403);
  });

  it("gets every tool and the default budget when the admin changes nothing, and no admin power", async () => {
    const env = siteEnv();
    const alice = await signedIn(env, ALICE, false);
    const { client } = await me(alice);
    await change(await signedIn(env, OWNER), client, { approved: true });
    const now = await me(alice);
    expect(now.tools).toHaveLength(Object.values(ToolName).length + 2); // and usage, usage_log
    expect(now.budget.cap_usd).toBe(0.25);
    expect((await alice.json("/api/site/admin/people")).status).toBe(403);
    expect((await alice.json("/api/site/keys", { body: { label: "k", admin: true } })).status).toBe(403);
    const { key } = (await alice.json<{ key: string }>("/api/site/keys", { body: { label: "k" } })).body;
    expect((await call("/v1/admin/providers", { env, key })).status).toBe(403);
  });

  it("cannot approve themself, and an admin waits for no one", async () => {
    const env = siteEnv();
    const alice = await signedIn(env, ALICE, false);
    expect((await change(alice, (await me(alice)).client, { approved: true })).status).toBe(403);
    expect((await me(await signedIn(env, OWNER, false))).approved).toBe(true);
  });

  it("stays out when refused, with no way round", async () => {
    const env = siteEnv();
    const alice = await signedIn(env, ALICE, false);
    const { client } = await me(alice);
    const owner = await signedIn(env, OWNER);
    await change(owner, client, { blocked: true });
    expect((await alice.json("/api/site/me")).status).toBe(403);
    expect((await (await signedIn(env, ALICE, false).catch(() => alice)).json("/api/site/me")).status).toBe(403);
  });

  it("tells the owner who is waiting, where to answer, and nothing about admins", async () => {
    const sent = stubGithub([ALICE, OWNER], () => Response.json({ status: 1 }));
    const env = siteEnv({ PUSHOVER_TOKEN: "t", PUSHOVER_USER: "u" });
    await me(await signedIn(env, OWNER));
    await me(await signedIn(env, ALICE, false));
    const pushes = sent.filter((s) => s.url.includes("pushover"));
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.body).toMatch(/alice wants in.*\/admin/s);
  });
});

describe("the approval email", () => {
  const mailbox = () => {
    const sent: { to: string; from: { email: string }; subject: string; text: string }[] = [];
    return { sent, EMAIL: { send: async (m: (typeof sent)[number]) => void sent.push(m) }, EMAIL_FROM: "hello@mcpy.test" };
  };

  it("is sent once, at the first approval, with the budget they got", async () => {
    const { sent, ...vars } = mailbox();
    const env = siteEnv(vars);
    const alice = await signedIn(env, ALICE, false);
    expect((await me(alice)).emails).toBe(true);
    const { client } = await me(alice);
    const owner = await signedIn(env, OWNER);
    expect((await change(owner, client, { approved: true, cap_usd: 2 })).body.emailed).toBe(true);
    expect((await change(owner, client, { approved: true, cap_usd: 3 })).body.emailed).toBe(false);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: ALICE.email, from: { email: "hello@mcpy.test" } });
    expect(sent[0]!.text).toContain("$2.00 a day");
    expect(sent[0]!.text).toContain("https://mcpy.test/mcp");
  });

  it("does not stop an approval when it fails, or when email is off", async () => {
    for (const vars of [{ EMAIL: { send: () => Promise.reject(new Error("no")) }, EMAIL_FROM: "hello@mcpy.test" }, {}]) {
      const env = siteEnv(vars);
      const alice = await signedIn(env, ALICE, false);
      const { client } = await me(alice);
      expect((await change(await signedIn(env, OWNER), client, { approved: true })).status).toBe(200);
      expect((await me(alice)).approved).toBe(true);
    }
  });
});
