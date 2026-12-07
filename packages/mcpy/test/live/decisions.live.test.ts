/**
 * The decision models on 136 real listings (2026-11-30), labeled by hand:
 * 104 are what the query asks for, 32 are not (covers, other editions, lots,
 * older consoles). Through shopping's own matching. Costs about $0.02.
 * Needs CF_ACCOUNT_ID and CF_AI_TOKEN (Workers AI); skipped without them.
 */

import { describe, expect, it } from "vitest";
import { LayeredCache } from "mcpy";
import { workersAiDecisions, WorkersAiModel } from "mcpy/providers";
import { Telemetry } from "mcpy/telemetry";
import { CircuitBreaker } from "../../src/engine/breaker.js";
import { Engine, EngineLimitsSchema } from "../../src/engine/engine.js";
import { HttpClient } from "../../src/http/client.js";
import { matchListings } from "../../src/services/shopping/match.js";
import { ShoppingSearchInputSchema, type Listing } from "../../src/services/shopping/schema.js";
import { fixtureJson } from "../helpers.js";
import { has, k } from "./keys.js";

interface Case { query: string; wanted: string; listings: (Pick<Listing, "title" | "price" | "condition"> & { match: boolean })[] }
const cases = fixtureJson<Case[]>("decisions/listings.json");

async function run(model: string, inputs: Record<string, unknown>): Promise<unknown> {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${k["CF_ACCOUNT_ID"]}/ai/run/${model}`, { method: "POST", headers: { Authorization: `Bearer ${k["CF_AI_TOKEN"]}`, "Content-Type": "application/json" }, body: JSON.stringify(inputs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()) as { result: unknown }).result;
}

async function score(model: WorkersAiModel, wanted: boolean) {
  const engine = new Engine({
    pageProviders: [], searchProviders: [], paperProviders: [], decisionProviders: [workersAiDecisions({ model, run })],
    cache: new LayeredCache(), http: new HttpClient({ fetch, retry: { retries: 0 } as never }), breaker: new CircuitBreaker({ threshold: 99, cooldownMs: 1 } as never),
    limits: EngineLimitsSchema.parse({ decisionTimeoutMs: 20_000 }), userAgents: { defaultProfile: "default" },
  });
  const telemetry = Telemetry.noop();
  const scope = { telemetry, parent: telemetry.startSpan("t" as never, {}).context };
  let letIn = 0, missed = 0, worst = 1, ms = 0;
  for (const c of cases) {
    const input = ShoppingSearchInputSchema.parse({ marketplaces: ["ebay"], query: c.query, ...(wanted ? { wanted: c.wanted } : {}) });
    const started = Date.now();
    const { rows, status } = await matchListings(engine, input, c.listings.map(({ match: _m, ...l }) => l as Listing), scope);
    ms = Math.max(ms, Date.now() - started);
    expect(status).toBe("scored");
    const yes = rows.filter((_, i) => c.listings[i]!.match).map((r) => r.match!);
    const no = rows.filter((_, i) => !c.listings[i]!.match).map((r) => r.match!);
    letIn += no.filter((s) => s >= 0.5).length;
    missed += yes.filter((s) => s < 0.5).length;
    const pairs = yes.flatMap((y) => no.map((n) => (y > n ? 1 : y === n ? 0.5 : 0)));
    worst = Math.min(worst, pairs.reduce<number>((a, b) => a + b, 0) / pairs.length);
  }
  console.log(model, wanted ? "wanted" : "query only", { letIn, missed, worstRanking: Number(worst.toFixed(3)), slowestSearchMs: ms });
  return { letIn, missed, worst };
}

describe.skipIf(!has("CF_ACCOUNT_ID", "CF_AI_TOKEN"))("listing matches on real listings", () => {
  it.each([true, false])("clef (wanted: %s) lets almost nothing wrong in and ranks right rows first", async (wanted) => {
    const r = await score(WorkersAiModel.Clef, wanted);
    expect(r.letIn).toBeLessThanOrEqual(2);
    expect(r.missed).toBeLessThanOrEqual(wanted ? 8 : 16);
    expect(r.worst).toBeGreaterThan(0.93);
  });

  it("clef_flash is good enough to stand in", async () => {
    const r = await score(WorkersAiModel.ClefFlash, true);
    expect(r.letIn).toBeLessThanOrEqual(12);
    expect(r.worst).toBeGreaterThan(0.7);
  });
});
