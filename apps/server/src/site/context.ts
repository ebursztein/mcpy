/**
 * What every /api/site route runs behind: accounts set up, the website's own
 * host, a signed-in person who is not blocked, and, for a change, a request
 * from the website's own pages.
 *
 * A session works here and nowhere else: /v1 and /mcp never read cookies, so
 * no other site can spend a signed-in person's budget through their browser.
 */

import type { Context, MiddlewareHandler } from "hono";
import { ErrorCode, invalidInput, LogLevel, McpyError } from "mcpy";
import { Attr } from "mcpy/telemetry";
import type { z } from "zod";
import { accountsFor } from "../accounts/accounts.js";
import { clientOfPerson, markSeen, personOf } from "../accounts/people.js";
import { pageSafely, PushPriority, type Push } from "../alerts.js";
import { clientNames, configuredClients, ClientRole } from "../clients.js";
import { workerCtx, type AppEnv } from "../http/context.js";
import { usageCaps } from "../http/usage-caps.js";
import { pagerFor } from "../pager.js";
import { errorResponse } from "../rest.js";
import type { UsageDeps } from "../usage/api.js";

type SiteMiddleware = MiddlewareHandler<AppEnv>;
export type SiteContext = Context<AppEnv>;

const refuse = (code: ErrorCode, message: string) => errorResponse(new McpyError(code, message), { "Cache-Control": "no-store" });

/** The website's own host only: cookies, sign-in callbacks and tokens all name it. */
export const withAccounts: SiteMiddleware = async (c, next) => {
  const accounts = accountsFor(c.env, c.get("config"));
  if (!accounts || new URL(c.req.url).host !== new URL(accounts.config.siteUrl).host) return refuse(ErrorCode.NotFound, "not found");
  c.set("accounts", accounts);
  await next();
};

/** A change must come from the website itself: browsers state Origin on every such request. */
export const sameOrigin: SiteMiddleware = async (c, next) => {
  if (c.req.method !== "GET" && c.req.header("Origin") !== c.get("accounts").config.siteUrl) return refuse(ErrorCode.Forbidden, "requests must come from the website");
  await next();
};

/** Alert the owner after the response; without a pager, nothing. */
export function alertOwner(c: SiteContext, push: Omit<Push, "priority">): void {
  const pager = pagerFor(c.env, c.get("config"));
  if (pager) workerCtx(c).waitUntil(pageSafely(() => pager.send({ ...push, priority: PushPriority.Normal }), c.get("base")));
}

export const signedIn: SiteMiddleware = async (c, next) => {
  const { db, auth } = c.get("accounts");
  const { headers, response } = await (await auth()).api.getSession({ headers: c.req.raw.headers, returnHeaders: true });
  if (!response) return refuse(ErrorCode.Unauthorized, "not signed in");
  const config = c.get("config");
  const { person, isNew } = await personOf(db, response.user.id, config);
  if (isNew) alertOwner(c, { title: "Omni Toolkit: someone new signed in", message: `${person.name} <${person.email}> signed in (${person.accounts.join(", ")}) as ${person.clientName}, capped at $${person.capUsd.toFixed(2)} a day.` });
  if (person.blocked) return refuse(ErrorCode.Forbidden, "this account is blocked");
  c.set("person", person);
  c.set("client", clientOfPerson(person));
  workerCtx(c).waitUntil(markSeen(db, person).catch((err: unknown) => c.get("base").log(LogLevel.Warn, "account bookkeeping failed", { [Attr.Reason]: String(err) })));
  await next();
  c.res.headers.set("Cache-Control", "no-store");
  // A session past its halfway mark is extended: its new cookie goes out with the answer.
  for (const cookie of headers?.getSetCookie() ?? []) c.res.headers.append("Set-Cookie", cookie);
};

export const adminOnly: SiteMiddleware = async (c, next) => {
  if (c.get("person").role !== ClientRole.Admin) return refuse(ErrorCode.Forbidden, "admin only");
  await next();
};

export function parsed<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  throw invalidInput(result.error);
}

export async function bodyOf<S extends z.ZodType>(c: SiteContext, schema: S): Promise<z.output<S>> {
  const raw: unknown = await c.req.raw.json().catch(() => undefined);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new McpyError(ErrorCode.InvalidInput, "body must be a JSON object");
  return parsed(schema, raw);
}

/** What the usage views read; refused without the USAGE binding. */
export function usageOf(c: SiteContext): UsageDeps {
  const config = c.get("config");
  if (!c.env.USAGE) throw new McpyError(ErrorCode.NotFound, "usage is not recorded (no USAGE binding)");
  return {
    log: c.env.USAGE,
    ...(c.env.BUDGET ? { budget: c.env.BUDGET } : {}),
    clients: clientNames(configuredClients(config)),
    capFor: usageCaps(c),
  };
}
