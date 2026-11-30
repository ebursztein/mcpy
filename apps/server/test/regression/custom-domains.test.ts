// A custom domain missing from ALLOWED_HOSTNAMES resolves and then has every
// MCP call rejected; a hostname without a route never receives any.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const ConfigSchema = z.object({
  env: z.record(
    z.string(),
    z.object({
      routes: z.array(z.object({ pattern: z.string(), custom_domain: z.boolean().optional() })).default([]),
      vars: z.object({ ALLOWED_HOSTNAMES: z.string().default("") }),
    }),
  ),
});

// wrangler.jsonc only uses whole-line comments; anything else fails JSON.parse.
const text = readFileSync(new URL("../../wrangler.jsonc", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "");
const { env } = ConfigSchema.parse(JSON.parse(text));

describe("custom domains in wrangler.jsonc", () => {
  it.each(Object.entries(env))("%s accepts exactly the hostnames it serves", (_name, { routes, vars }) => {
    const served = routes.filter((r) => r.custom_domain).map((r) => r.pattern);
    expect(vars.ALLOWED_HOSTNAMES.split(",").filter(Boolean).sort()).toEqual(served.sort());
  });

  it("lytl serves omnitoolkit.app, and tools.ly.tl until its clients have moved", () => {
    expect(env.lytl.routes.map((r) => r.pattern)).toEqual(["omnitoolkit.app", "tools.ly.tl"]);
  });
});
