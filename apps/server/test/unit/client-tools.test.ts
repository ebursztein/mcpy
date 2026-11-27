/**
 * Tools per client: a friend's key is given a list of tool names and sees
 * only those. Over MCP only they are listed; over REST every other route is
 * forbidden.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorBodySchema, ErrorCode, RestRoute, ToolName, type McpyError } from "mcpy";
import { ClientRole, parseClients } from "../../src/clients.js";
import { AdminRoute } from "../../src/rest.js";
import { UsageRoute } from "../../src/usage/api.js";
import { ADMIN_KEY, call, INITIALIZE, makeEnv, rpc, stubNetwork, usageNamespace } from "./harness.js";

const FRIEND = "friend-key-0123456789abcdef";
const SCOUT = "scout-key-0123456789abcdef";
const FASHION = [ToolName.ShoppingFashion, ToolName.ShoppingSimilar, ToolName.ShoppingItem];
const CLIENTS = `marianna:${FRIEND}:${FASHION.join("+")},scout:${SCOUT}:user:web_search+usage,ops:${ADMIN_KEY}:admin`;

const parseError = (raw: string, roles?: Parameters<typeof parseClients>[1]) => {
  try {
    parseClients(raw, roles);
  } catch (e) {
    return e as McpyError;
  }
  return undefined;
};

describe("MCPY_CLIENTS tools", () => {
  it("reads +-joined tool names after the key, with or without a role", () => {
    const [marianna, scout, ops] = parseClients(CLIENTS);
    expect(marianna).toEqual({ name: "marianna", key: FRIEND, role: ClientRole.User, tools: FASHION });
    expect(scout).toEqual({ name: "scout", key: SCOUT, role: ClientRole.User, tools: [ToolName.Search, "usage"] });
    expect(ops).toEqual({ name: "ops", key: ADMIN_KEY, role: ClientRole.Admin });
  });

  it("keeps a key ending in something that is not a tool name whole", () => {
    expect(parseClients(`a:${FRIEND}:fash`)[0]).toMatchObject({ key: `${FRIEND}:fash` });
  });

  it("refuses an unknown tool name instead of reading it as part of the key", () => {
    expect(parseError(`m:${FRIEND}:shoping_fashion+shopping_item`)?.message).toBe("MCPY_CLIENTS gives m unknown tools: shoping_fashion");
    // Toolset names are not tools.
    expect(parseError(`m:${FRIEND}:fashion+web`)?.message).toBe("MCPY_CLIENTS gives m unknown tools: fashion, web");
  });

  // Review 2026-11-27: these were folded into the key, locking the client out without a word.
  it.each([
    ["a misspelled single tool", `m:${FRIEND}:usge`, "unknown tools: usge"],
    ["a trailing +", `m:${FRIEND}:web_fetch+`, "unknown tools: (empty)"],
    ["a capitalized tool", `m:${FRIEND}:Web_fetch`, "unknown tools: Web_fetch"],
    ["tools before the role", `m:${FRIEND}:usage:admin`, "its role and tools in the wrong order: name:key:role:tools"],
    ["the role twice", `m:${FRIEND}:admin:admin`, "its role and tools in the wrong order: name:key:role:tools"],
  ])("refuses %s", (_label, raw, message) => {
    expect(parseError(raw)?.message).toBe(`MCPY_CLIENTS gives m ${message}`);
  });

  it("keeps a key whose last segment is a word unlike any tool, as main did", () => {
    expect(parseClients(`m:${FRIEND}:def_ghi`)[0]).toMatchObject({ key: `${FRIEND}:def_ghi`, role: ClientRole.User });
    expect(parseClients(`m:${FRIEND}:def_ghi:admin:web_fetch`)[0]).toMatchObject({ key: `${FRIEND}:def_ghi`, role: ClientRole.Admin, tools: [ToolName.Fetch] });
  });

  it("refuses different tools for keys of one client, in any order", () => {
    expect(parseError(`m/a:${FRIEND}:shopping_fashion,m/b:${SCOUT}:web_search`)?.message).toMatch(/different tools/);
    expect(parseError(`m/a:${FRIEND}:shopping_fashion+shopping_item,m/b:${SCOUT}:shopping_item+shopping_fashion`)).toBeUndefined();
  });
});

describe("tools per role (USER_TOOLS, ADMIN_TOOLS)", () => {
  beforeEach(() => void stubNetwork());
  afterEach(() => vi.unstubAllGlobals());
  const roles = { user: [...FASHION, ToolName.Search, "usage" as const] };

  it("gives a client without a list its role's tools, and leaves a role without a set unlimited", () => {
    const [alice, ops] = parseClients(`alice:${FRIEND},ops:${ADMIN_KEY}:admin`, roles);
    expect(alice!.tools).toEqual(roles.user);
    expect(ops!.tools).toBeUndefined();
  });

  it("keeps a client's list inside its role's, and refuses one beyond it", () => {
    expect(parseClients(CLIENTS, roles)[0]!.tools).toEqual(FASHION);
    expect(parseError(`m:${FRIEND}:shopping_fashion+crypto_coin`, roles)?.message).toBe("MCPY_CLIENTS gives m tools the user role may not have: crypto_coin");
  });

  it("holds every user key to USER_TOOLS over MCP and REST", async () => {
    const e = makeEnv({ MCPY_CLIENTS: `alice:${FRIEND},ops:${ADMIN_KEY}:admin`, USER_TOOLS: "shopping_fashion,shopping_item", USAGE: usageNamespace() });
    await rpc("initialize", INITIALIZE, { env: e, key: FRIEND });
    const { message } = await rpc("tools/list", {}, { env: e, key: FRIEND });
    expect(((message.result?.tools ?? []) as { name: string }[]).map((t) => t.name).sort()).toEqual([ToolName.ShoppingFashion, ToolName.ShoppingItem].sort());
    expect((await call(`${RestRoute.Search}?query=rust`, { env: e, key: FRIEND })).status).toBe(403);
    expect((await call(UsageRoute.Summary, { env: e, key: FRIEND })).status).toBe(403);
    expect((await call(UsageRoute.Summary, { env: e, key: ADMIN_KEY })).status).toBe(200);
  });

  it("refuses an unknown tool name in USER_TOOLS at startup", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await call(RestRoute.Search, { env: makeEnv({ USER_TOOLS: "shoping_fashion" }), key: ADMIN_KEY });
    expect(res.status).toBe(500);
    // The detail goes to the log, not to the caller.
    expect(String(logged.mock.calls[0]?.[0])).toMatch(/configuration error.*USER_TOOLS/);
    logged.mockRestore();
  });
});

describe("admin routes", () => {
  beforeEach(() => void stubNetwork());
  afterEach(() => vi.unstubAllGlobals());

  // Review 2026-11-27, decided: the operator's routes follow the role, not the tools list.
  it("stay the admin role's whatever its tools; the dashboard also needs usage", async () => {
    const env = makeEnv({ MCPY_CLIENTS: `ops:${ADMIN_KEY}:admin:web_fetch,marianna:${FRIEND}:${FASHION.join("+")}`, USAGE: usageNamespace() });
    expect((await call(AdminRoute.Providers, { env, key: ADMIN_KEY })).status).toBe(200);
    expect((await call(UsageRoute.Dashboard, { env, key: ADMIN_KEY })).status).toBe(403);
    expect((await call(AdminRoute.Providers, { env, key: FRIEND })).status).toBe(403);
  });
});

describe("a client given the fashion tools", () => {
  beforeEach(() => void stubNetwork());
  afterEach(() => vi.unstubAllGlobals());
  const env = () => makeEnv({ MCPY_CLIENTS: CLIENTS, USAGE: usageNamespace() });

  it("lists only the fashion tools over MCP", async () => {
    const e = env();
    await rpc("initialize", INITIALIZE, { env: e, key: FRIEND });
    const { message } = await rpc("tools/list", {}, { env: e, key: FRIEND });
    expect(((message.result?.tools ?? []) as { name: string }[]).map((t) => t.name).sort()).toEqual([...FASHION].sort());
    const other = await rpc("tools/list", {}, { env: e, key: ADMIN_KEY });
    expect(((other.message.result?.tools ?? []) as { name: string }[]).map((t) => t.name)).toEqual(expect.arrayContaining([ToolName.Search, "usage"]));
  });

  it("is forbidden other REST routes and usage, and allowed its own", async () => {
    const e = env();
    const search = await call(`${RestRoute.Search}?query=rust`, { env: e, key: FRIEND });
    expect(search.status).toBe(403);
    expect(ErrorBodySchema.parse(await search.json()).error).toMatchObject({ code: ErrorCode.Forbidden, message: "this key has no access to web_search" });
    expect((await call(UsageRoute.Summary, { env: e, key: FRIEND })).status).toBe(403);
    // Allowed: the request reaches the tool, which validates it.
    const fashion = await call(RestRoute.ShoppingFashion, { env: e, key: FRIEND, body: { query: "x", junk: 1 } });
    expect(ErrorBodySchema.parse(await fashion.json()).error.code).toBe(ErrorCode.InvalidInput);
  });

  it("keeps fetch_batch behind web_fetch: a batch is fetches", async () => {
    const e = env();
    const batch = await call(RestRoute.FetchBatch, { env: e, key: SCOUT, body: { requests: [{ url: "https://elie.net" }] } });
    expect(batch.status).toBe(403);
    expect(ErrorBodySchema.parse(await batch.json()).error.message).toBe("this key has no access to web_fetch");
  });

  it("gives web_search+usage those two and nothing else, not even usage_log", async () => {
    const e = env();
    expect((await call(UsageRoute.Summary, { env: e, key: SCOUT })).status).toBe(200);
    expect((await call(UsageRoute.Log, { env: e, key: SCOUT })).status).toBe(403);
    expect((await call(RestRoute.Fetch, { env: e, key: SCOUT, body: { url: "https://elie.net" } })).status).toBe(403);
    expect((await call(RestRoute.ShoppingFashion, { env: e, key: SCOUT, body: { query: "x" } })).status).toBe(403);
    await rpc("initialize", INITIALIZE, { env: e, key: SCOUT });
    const { message } = await rpc("tools/list", {}, { env: e, key: SCOUT });
    expect(((message.result?.tools ?? []) as { name: string }[]).map((t) => t.name).sort()).toEqual([ToolName.Search, "usage"].sort());
  });
});
