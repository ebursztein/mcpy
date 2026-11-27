/**
 * 2026-11-26: one client, several keys (one per app: Claude, ChatGPT), under
 * the same quotas. Also a regression: one key listed under two entries used to
 * belong silently to the first. Never delete these.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorCode, McpyError, RestRoute } from "mcpy";
import { clientNames, ClientRole, findClient, parseClients } from "../../src/clients.js";
import { UsageRoute } from "../../src/usage/api.js";
import { UsageLogResultSchema, UsageResultSchema } from "../../src/usage/schema.js";
import { ADMIN_KEY, articleUrl, call, makeEnv, stubNetwork, usageNamespace } from "./harness.js";

const CLAUDE = "claude-key-0123456789abcdef";
const CHATGPT = "chatgpt-key-0123456789abcdef";
const CLIENTS = `elie/claude:${CLAUDE},elie/chatgpt:${CHATGPT},ops:${ADMIN_KEY}:admin`;

const refusal = (raw: string) => {
  try {
    parseClients(raw);
  } catch (err) {
    return err as McpyError;
  }
  throw new Error("expected a refusal");
};

describe("MCPY_CLIENTS with several keys per client", () => {
  it("parses name/label entries and maps every key to the one name", async () => {
    const clients = parseClients(CLIENTS);
    expect(clients.slice(0, 2)).toEqual([
      { name: "elie", label: "claude", key: CLAUDE, role: ClientRole.User },
      { name: "elie", label: "chatgpt", key: CHATGPT, role: ClientRole.User },
    ]);
    expect(clientNames(clients)).toEqual(["elie", "ops"]);
    expect((await findClient(clients, CHATGPT))?.name).toBe("elie");
  });

  it.each([
    [`elie/claude:${CLAUDE},elie/claude:${CHATGPT}`, /two keys for elie\/claude/],
    [`elie/claude:${CLAUDE},elie/chatgpt:${CHATGPT}:admin`, /different roles/],
    [`elie/claude:${CLAUDE},bob:${CLAUDE}`, /same key twice/],
    [`elie/Claude:${CLAUDE}`, /entry 1 is invalid/],
  ])("refuses %s", (raw, message) => {
    const err = refusal(raw);
    expect(err.code).toBe(ErrorCode.Internal);
    expect(err.message).toMatch(message);
    expect(JSON.stringify(err.toJSON())).not.toContain(CLAUDE);
  });
});

describe("keys of one client share its usage and cap", () => {
  beforeEach(() => {
    stubNetwork();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("logs each call under the client, with the key's label", async () => {
    const env = makeEnv({ MCPY_CLIENTS: CLIENTS, USAGE: usageNamespace() });
    expect((await call(RestRoute.Fetch, { env, key: CLAUDE, body: { url: articleUrl("claude") } })).status).toBe(200);
    expect((await call(RestRoute.Fetch, { env, key: CHATGPT, body: { url: articleUrl("chatgpt") } })).status).toBe(200);
    const usage = UsageResultSchema.parse(await (await call(UsageRoute.Summary, { env, key: CLAUDE })).json());
    expect(usage).toMatchObject({ client: "elie", totals: { calls: 2 } });
    const log = UsageLogResultSchema.parse(await (await call(UsageRoute.Log, { env, key: CHATGPT })).json());
    expect(log.calls.map((c) => [c.client, c.key_label])).toEqual([
      ["elie", "chatgpt"],
      ["elie", "claude"],
    ]);
  });

  it("takes the rate limit per client, not per key", async () => {
    const keys: string[] = [];
    const env = makeEnv({ MCPY_CLIENTS: CLIENTS, RATE_LIMITER: { limit: async ({ key }: { key: string }) => (keys.push(key), { success: true }) } });
    await call(RestRoute.Fetch, { env, key: CLAUDE, body: { url: articleUrl("rl1") } });
    await call(RestRoute.Fetch, { env, key: CHATGPT, body: { url: articleUrl("rl2") } });
    expect(keys).toEqual(["elie", "elie"]);
  });
});
