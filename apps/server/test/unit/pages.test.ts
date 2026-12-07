/** The website's pages: only where sign-in works, only the paths that exist. */

import { describe, expect, it } from "vitest";
import type { Env } from "../../src/env.js";
import { siteEnv } from "./accounts-harness.js";
import { BASE, call, makeEnv } from "./harness.js";

const ASSETS = { fetch: async (request: Request) => new Response(`page ${new URL(request.url).pathname}`, { headers: { "content-type": "text/html" } }) };
const page = (path: string, env: Env) => call(path, { key: null, env });

describe("the website's pages", () => {
  it("are the one document at each known path", async () => {
    for (const path of ["/", "/keys", "/admin", "/sign-in?error=x", "/consent?client_id=c"]) {
      const response = await page(path, siteEnv({ ASSETS }));
      expect(response.status, path).toBe(200);
      expect(await response.text()).toBe("page /");
    }
  });

  it("are not at any other path", async () => {
    for (const path of ["/dashboard", "/keys/", "/index", "/api", "/.env"]) expect((await page(path, siteEnv({ ASSETS }))).status, path).toBe(404);
  });

  it("are not served without accounts or without the built site", async () => {
    for (const env of [makeEnv({ ASSETS }), siteEnv(), siteEnv({ ASSETS, AUTH_SECRET: undefined })]) expect((await page("/", env)).status).toBe(404);
  });

  it("send people from the server's other addresses to the site, without the query", async () => {
    const response = await page("/keys?key=secret", siteEnv({ ASSETS, SITE_URL: "https://site.test" }));
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("https://site.test/keys");
    expect(BASE).not.toBe("https://site.test");
  });
});
