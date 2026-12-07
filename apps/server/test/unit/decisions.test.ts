import { readFileSync } from "node:fs";
import { ProviderId } from "mcpy/providers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadEnv } from "../../src/env.js";
import { buildProviders } from "../../src/providers.js";
import { ADMIN_KEY, call, makeEnv, stubNetwork } from "./harness.js";

beforeEach(() => {
  stubNetwork();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("decision models", () => {
  it("run on the AI binding, the precise model first", async () => {
    const run = vi.fn(async () => ({ answers: { q: { type: "noul", noul: 0.9 } } }));
    const { decisions } = buildProviders(loadEnv({}), { ai: { run } });
    expect(decisions.map((p) => p.id)).toEqual([ProviderId.Clef, ProviderId.ClefFlash]);
    const req = { state: "x", questions: { q: { type: "yes_no" as const, ask: "?" } } };
    expect(await decisions[1]!.decide(req, {} as never)).toEqual({ q: { type: "yes_no", probability: 0.9 } });
    expect(run).toHaveBeenCalledWith("@cf/cloudflare/clef-flash", expect.objectContaining({ model: "clef-flash" }));
  });

  it("are skipped without the binding, and follow DECISION_PROVIDERS", () => {
    const none = buildProviders(loadEnv({}));
    expect(none.decisions).toEqual([]);
    expect(none.skipped.decisions.map((s) => s.id)).toEqual([ProviderId.Clef, ProviderId.ClefFlash]);
    const lite = buildProviders(loadEnv({ DECISION_PROVIDERS: "clef_flash" }), { ai: { run: async () => ({}) } });
    expect(lite.decisions.map((p) => p.id)).toEqual([ProviderId.ClefFlash]);
  });

  it("are listed for admins", async () => {
    const res = await call("/v1/admin/providers", { key: ADMIN_KEY, env: makeEnv({ AI: { run: async () => ({}) } }) });
    expect(((await res.json()) as { decisions: string[] }).decisions).toEqual(["clef", "clef_flash"]);
  });

  it("are bound in the deployment only: an AI binding needs Cloudflare even in local dev", () => {
    const config = JSON.parse(readFileSync(new URL("../../wrangler.jsonc", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, ""));
    expect(config.ai).toBeUndefined();
    expect(config.env.lytl.ai).toEqual({ binding: "AI" });
  });
});
