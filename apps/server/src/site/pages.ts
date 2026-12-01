/**
 * The website's pages (apps/web, built into static assets). Every page is the
 * same document; the paths are listed so an unknown one stays a 404. The
 * server's other addresses send people to the site's own, where sign-in works.
 */

import { Hono } from "hono";
import { ErrorCode, McpyError } from "mcpy";
import { accountsFor } from "../accounts/accounts.js";
import { SignInPage } from "../accounts/config.js";
import { configured } from "../http/pipeline.js";
import type { AppEnv } from "../http/context.js";
import { errorResponse } from "../rest.js";

const PAGES = ["/", "/keys", "/admin", SignInPage.Login, SignInPage.Consent];

export const pageRoutes = new Hono<AppEnv>();

for (const page of PAGES)
  pageRoutes.get(page, configured, async (c) => {
    const accounts = accountsFor(c.env, c.get("config"));
    const assets = c.env.ASSETS;
    if (!accounts || !assets) return errorResponse(new McpyError(ErrorCode.NotFound, "not found"));
    const url = new URL(c.req.url);
    const site = new URL(accounts.config.siteUrl);
    if (url.host !== site.host) return c.redirect(new URL(url.pathname, site).href, 302);
    return assets.fetch(new Request(new URL("/", url), { headers: c.req.raw.headers }));
  });
