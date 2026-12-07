/**
 * Named API clients. MCPY_CLIENTS holds `name[/label]:key[:role][:tools]`
 * entries, comma separated. Each key maps to a client name that shows up in every log
 * line, span and metric; the rate limit, daily cap and usage are the name's.
 *
 * A client may hold several keys (one per app: `elie/claude:...,elie/chatgpt:...`),
 * all under the same quotas. The label tells them apart in the usage log, so a
 * leaked key can be found and replaced alone.
 *
 * Tools (`shopping_fashion+shopping_similar+shopping_item`) limit what a client
 * sees: over MCP only those tools are listed, over REST the other routes answer
 * forbidden. Without them a client has every tool. The names are the MCP tool
 * names: the SDK's, plus the server's `usage` and `usage_log` (the client's own
 * usage).
 *
 * Each role has the tools it may be given (USER_TOOLS, ADMIN_TOOLS; unset:
 * every tool). A client without a list gets its role's tools; a client whose
 * list goes beyond them is refused at startup, so a key is never quietly
 * given less (or more) than its entry says.
 */

import { ErrorCode, McpyError, ToolName, ToolNameSchema } from "mcpy";
import { z } from "zod";
import type { ServerEnv } from "./env.js";

export const ClientRole = { User: "user", Admin: "admin" } as const;
export const ClientRoleSchema = z.enum([ClientRole.User, ClientRole.Admin]);
export type ClientRole = z.infer<typeof ClientRoleSchema>;

/** The server's own tools: a client's usage. */
export const UsageTool = { Summary: "usage", Log: "usage_log" } as const;
export const UsageToolSchema = z.enum([UsageTool.Summary, UsageTool.Log]);
export type UsageTool = z.infer<typeof UsageToolSchema>;

/** Every tool a client can be given: the SDK's and the server's. */
export const ClientToolSchema = z.union([ToolNameSchema, UsageToolSchema]);
export type ClientTool = z.infer<typeof ClientToolSchema>;
export const ALL_TOOLS: readonly ClientTool[] = ClientToolSchema.options.flatMap((o) => o.options);

/** The tools each role may be given; a missing or empty list: every tool. */
export type RoleTools = Partial<Record<ClientRole, readonly ClientTool[]>>;

const NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/;
/** Signed-in people's names (accounts/people.ts), which no configured client may take. */
const PERSON_NAME = /^u-[0-9a-z]{8}$/;
export const isPersonName = (name: string): boolean => PERSON_NAME.test(name);

export const LabelSchema = z.string().regex(NAME, "key labels are lowercase letters, digits, _ and -");

export const ClientSchema = z.object({
  name: z.string().regex(NAME, "client names are lowercase letters, digits, _ and -").refine((n) => !isPersonName(n), "names like u-1a2b3c4d belong to signed-in people"),
  label: LabelSchema.optional().describe("Which of the client's keys this is"),
  key: z.string().min(24, "keys must be at least 24 characters"),
  role: ClientRoleSchema.default(ClientRole.User),
  tools: z.array(ClientToolSchema).min(1).optional().describe("Undefined: every tool"),
});
/** The signed-in person a client is, and the key they came with. */
export interface SignedIn {
  userId: string;
  capUsd: number;
  underCeiling: boolean;
  /** An admin: their keys are the server's own apps. */
  ownsServer: boolean;
  /** Set for an app's own user: its name, for the owner's alerts. */
  app?: string;
  key?: { id: string; capUsd?: number };
}
/** A configured client, or a signed-in person's (then `person` is set and `key` is empty). */
export type Client = z.infer<typeof ClientSchema> & { person?: SignedIn };

/** The identity used when ALLOW_ANONYMOUS is on (local development). */
export const ANONYMOUS: Client = { name: "anonymous", key: "", role: ClientRole.Admin };

export function parseClients(raw: string | undefined, roles: RoleTools = {}): Client[] {
  const entries = (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const clients = entries.map((entry, index) => {
    const parsed = ClientSchema.safeParse(splitEntry(entry));
    if (!parsed.success) {
      throw new McpyError(ErrorCode.Internal, `MCPY_CLIENTS entry ${index + 1} is invalid`, parsed.error.issues.map((i) => i.message));
    }
    return withinRole(parsed.data, roles[parsed.data.role]);
  });
  checkKeys(clients);
  return clients;
}

/** The client's tools held to its role's: its role's when it lists none, refused beyond them. */
export function withinRole(client: Client, allowed: readonly ClientTool[] | undefined): Client {
  if (!allowed?.length) return client;
  if (!client.tools) return { ...client, tools: [...allowed] };
  const outside = client.tools.filter((t) => !allowed.includes(t));
  if (outside.length) throw new McpyError(ErrorCode.Internal, `MCPY_CLIENTS gives ${client.name} tools the ${client.role} role may not have: ${outside.join(", ")}`);
  return client;
}

/** Never name the key itself: errors reach logs. */
function checkKeys(clients: readonly Client[]): void {
  const fail = (message: string) => {
    throw new McpyError(ErrorCode.Internal, message);
  };
  // One key under two entries would silently belong to the first.
  if (new Set(clients.map((c) => c.key)).size !== clients.length) fail("MCPY_CLIENTS uses the same key twice");
  const seen = new Map<string, Client>();
  for (const c of clients) {
    const id = `${c.name}/${c.label ?? ""}`;
    if (seen.has(id)) fail(`MCPY_CLIENTS has two keys for ${c.name}${c.label ? `/${c.label}` : ""}: give each its own label (${c.name}/claude:...)`);
    seen.set(id, c);
    const first = clients.find((o) => o.name === c.name)!;
    if (first.role !== c.role) fail(`MCPY_CLIENTS gives ${c.name}'s keys different roles`);
    if ([...(first.tools ?? [])].sort().join("+") !== [...(c.tools ?? [])].sort().join("+")) fail(`MCPY_CLIENTS gives ${c.name}'s keys different tools`);
  }
}

/** MCPY_CLIENTS as configured, each client held to its role's tools (USER_TOOLS, ADMIN_TOOLS). */
export function configuredClients(config: Pick<ServerEnv, "MCPY_CLIENTS" | "USER_TOOLS" | "ADMIN_TOOLS">): Client[] {
  return parseClients(config.MCPY_CLIENTS, { [ClientRole.User]: config.USER_TOOLS, [ClientRole.Admin]: config.ADMIN_TOOLS });
}

/** Each client name once, in MCPY_CLIENTS order. */
export function clientNames(clients: readonly Client[]): string[] {
  return [...new Set(clients.map((c) => c.name))];
}

/** Whether the client may call this tool (a client without tools may call every one). */
export function mayUse(client: Client, tool: ClientTool): boolean {
  return !client.tools || client.tools.includes(tool);
}

/** The SDK tools a client's MCP session mounts (undefined: all). */
export function sdkTools(client: Client): ToolName[] | undefined {
  return client.tools?.filter((t): t is ToolName => ToolNameSchema.safeParse(t).success);
}

/**
 * `name[/label]:key[:role][:tools]`. The name (and label) end at the first ":"; from the end,
 * a `+`-joined list of tool names, then ":user" or ":admin"; everything between is the key, so
 * keys may contain ":" (`alice:KEY:root` keeps `:root`). What looks like a mistake is refused
 * rather than folded into the key, where it would lock the client out without a word:
 *   - a `+` list, or a name a typo away from a tool's, that names an unknown tool;
 *   - a role or tool list left at the end of the key: the suffixes are in the wrong order.
 */
function splitEntry(entry: string): { name: string; label?: string; key: string; role?: string; tools?: string[] } {
  const first = entry.indexOf(":");
  const who = first < 0 ? entry : entry.slice(0, first);
  const slash = who.indexOf("/");
  const id = slash < 0 ? { name: who } : { name: who.slice(0, slash), label: who.slice(slash + 1) };
  if (first < 0) return { ...id, key: "" };
  const refuse = (why: string) => {
    throw new McpyError(ErrorCode.Internal, `MCPY_CLIENTS gives ${id.name} ${why}`);
  };
  let key = entry.slice(first + 1);
  const tail = () => (key.lastIndexOf(":") >= 0 ? key.slice(key.lastIndexOf(":") + 1) : "");
  const cut = () => (key = key.slice(0, key.lastIndexOf(":")));
  let tools: string[] | undefined;
  if (isToolList(tail())) {
    tools = tail().split("+");
    cut();
  } else if (looksLikeTools(tail())) {
    refuse(`unknown tools: ${tail().split("+").filter((t) => !isTool(t)).map((t) => t || "(empty)").join(", ")}`);
  }
  let role: string | undefined;
  if (ClientRoleSchema.safeParse(tail()).success) {
    role = tail();
    cut();
  }
  if (ClientRoleSchema.safeParse(tail()).success || isToolList(tail())) refuse("its role and tools in the wrong order: name:key:role:tools");
  return { ...id, key, ...(role ? { role } : {}), ...(tools ? { tools } : {}) };
}

const isTool = (name: string): boolean => ClientToolSchema.safeParse(name).success;
const isToolList = (segment: string): boolean => segment !== "" && segment.split("+").every(isTool);

/** A `+` list of words, or one word a typo or two from a tool's name (case aside). */
function looksLikeTools(segment: string): boolean {
  if (!/^[a-z_+]+$/i.test(segment)) return false;
  if (segment.includes("+")) return true;
  const word = segment.toLowerCase();
  return ALL_TOOLS.some((t) => editDistance(word, t) <= 2);
}

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

/**
 * Where a client may put its key, in order of preference:
 *   Authorization: Bearer <key>   (MCP clients, API callers)
 *   X-API-Key: <key>              (simple HTTP clients)
 *   ?key=<key>                    (web agents that can only be given a URL)
 */
export function extractKey(request: Request, url: URL): string | undefined {
  const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1]?.trim();
  return bearer || request.headers.get("X-API-Key")?.trim() || url.searchParams.get("key")?.trim() || undefined;
}

/** Copy of the request without the URL key, so it is not passed downstream. */
export function stripUrlKey(request: Request, url: URL): Request {
  if (!url.searchParams.has("key")) return request;
  const clean = new URL(url);
  clean.searchParams.delete("key");
  return new Request(clean, request);
}

async function digest(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}

/** Constant-time: hash both sides so lengths match, then compare every byte. */
async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

/** The client owning `key`, checking every entry so timing does not leak a match position. */
export async function findClient(clients: Client[], key: string | undefined): Promise<Client | undefined> {
  if (!key) return undefined;
  let found: Client | undefined;
  for (const client of clients) {
    if ((await safeEqual(key, client.key)) && !found) found = client;
  }
  return found;
}
