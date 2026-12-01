/**
 * The website's API: sign-in (Better Auth, /api/auth) and the signed-in
 * person's pages (/api/site). The pages themselves are static (apps/web).
 */

import { Hono, type MiddlewareHandler } from "hono";
import { ErrorCode, McpyError } from "mcpy";
import { AUTH_PATH, signInProviders } from "../accounts/config.js";
import type { AppEnv } from "../http/context.js";
import { configured, traced, unhandled } from "../http/pipeline.js";
import { errorResponse, json } from "../rest.js";
import { accountRoutes } from "./account.js";
import { adminRoutes } from "./admin.js";
import { sameOrigin, signedIn, withAccounts } from "./context.js";

/** Anyone may call these, so they are limited per address; each counts on its own. */
const LIMITED = new Set(["/sign-in/social", "/oauth2/register", "/oauth2/token"].map((p) => AUTH_PATH + p));

const limitedSignIn: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (LIMITED.has(c.req.path) && c.env.AUTH_LIMITER) {
    const ip = c.req.header("cf-connecting-ip") ?? "unknown";
    if (!(await c.env.AUTH_LIMITER.limit({ key: `${c.req.path}:${ip}` })).success) return errorResponse(new McpyError(ErrorCode.RateLimited, "too many requests"), { "Retry-After": "60" });
  }
  await next();
};

export const siteRoutes = new Hono<AppEnv>();
for (const path of [`${AUTH_PATH}/*`, "/api/site/*"]) siteRoutes.use(path, configured, traced, withAccounts);

siteRoutes.all(`${AUTH_PATH}/*`, limitedSignIn, async (c) => (await c.get("accounts").auth()).handler(c.req.raw));

// Public: what the sign-in page offers.
siteRoutes.get("/api/site/config", (c) => json({ providers: signInProviders(c.get("accounts").config.env) }));

siteRoutes.use("/api/site/*", sameOrigin, signedIn);
siteRoutes.route("/api/site/admin", adminRoutes);
siteRoutes.route("/api/site", accountRoutes);
siteRoutes.all("/api/site/*", () => errorResponse(new McpyError(ErrorCode.NotFound, "not found")));

siteRoutes.onError((err, c) => (err instanceof McpyError ? errorResponse(err, { "Cache-Control": "no-store" }) : unhandled(err, c)));
