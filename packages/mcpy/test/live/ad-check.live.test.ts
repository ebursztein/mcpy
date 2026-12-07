/**
 * The ad check (services/realestate/fr/ad-check.ts) on 279 live Bien'ici ads
 * (Paris, Lyon, Nice, Bordeaux; 2026-12-06), labelled by reading each one:
 * 156 whole homes on market terms, 123 not (rooms in a flatshare or coliving,
 * life annuities and bare ownership, managed-residence units sold with their
 * lease, cellars, parking spaces, business premises, seasonal lets). Through
 * the same judging as the property tool. Costs about $0.02.
 * Needs CF_ACCOUNT_ID and CF_AI_TOKEN (Workers AI); skipped without them.
 */

import { describe, expect, it } from "vitest";
import { LayeredCache } from "mcpy";
import { workersAiDecisions, WorkersAiModel } from "mcpy/providers";
import { Telemetry } from "mcpy/telemetry";
import { CircuitBreaker } from "../../src/engine/breaker.js";
import { Engine, EngineLimitsSchema } from "../../src/engine/engine.js";
import { HttpClient } from "../../src/http/client.js";
import type { FoundAd } from "../../src/providers/realestate-fr-types.js";
import { FrHomeType, Transaction } from "../../src/schemas-realestate-fr.js";
import { judgeEach } from "../../src/services/judge.js";
import { adQuestion } from "../../src/services/realestate/fr/ad-check.js";
import { fixtureJson } from "../helpers.js";
import { has, k } from "./keys.js";

interface Labelled {
  id: string;
  transaction: Transaction;
  type: FrHomeType;
  title?: string;
  price_eur?: number;
  area_m2?: number;
  rooms?: number;
  text?: string;
  whole_home: boolean;
  not?: string;
}
const labelled = fixtureJson<Labelled[]>("decisions/ads-fr.json");

async function run(model: string, inputs: Record<string, unknown>): Promise<unknown> {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${k["CF_ACCOUNT_ID"]}/ai/run/${model}`, { method: "POST", headers: { Authorization: `Bearer ${k["CF_AI_TOKEN"]}`, "Content-Type": "application/json" }, body: JSON.stringify(inputs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()) as { result: unknown }).result;
}

const asAd = (l: Labelled): FoundAd => ({ id: l.id, url: "", transaction: l.transaction, type: l.type, title: l.title, priceEur: l.price_eur, areaM2: l.area_m2, rooms: l.rooms, description: l.text });

async function score(model: WorkersAiModel) {
  const engine = new Engine({
    pageProviders: [], searchProviders: [], paperProviders: [], decisionProviders: [workersAiDecisions({ model, run })],
    cache: new LayeredCache(), http: new HttpClient({ fetch, retry: { retries: 0 } as never }), breaker: new CircuitBreaker({ threshold: 99, cooldownMs: 1 } as never),
    limits: EngineLimitsSchema.parse({ decisionTimeoutMs: 20_000 }), userAgents: { defaultProfile: "default" },
  });
  const telemetry = Telemetry.noop();
  const scope = { telemetry, parent: telemetry.startSpan("t" as never, {}).context };
  const wrong: string[] = [];
  let letIn = 0, missed = 0, unscored = 0;
  const pairs: number[] = [];
  for (const transaction of [Transaction.Sale, Transaction.Rent]) {
    for (const type of [FrHomeType.Apartment, FrHomeType.House]) {
      const group = labelled.filter((l) => l.transaction === transaction && l.type === type);
      if (!group.length) continue;
      const judged = (await judgeEach(engine, group.map(asAd), adQuestion(type, transaction), scope))!;
      group.forEach((l, i) => {
        const s = judged.scores[i];
        if (s === undefined) return void unscored++;
        if (!l.whole_home && s >= 0.5) letIn++, wrong.push(`let in (${l.not}): ${l.title ?? l.id}`);
        if (l.whole_home && s < 0.5) missed++, wrong.push(`missed: ${l.title ?? l.id}`);
      });
      const yes = group.flatMap((l, i) => (l.whole_home && judged.scores[i] !== undefined ? [judged.scores[i]!] : []));
      const no = group.flatMap((l, i) => (!l.whole_home && judged.scores[i] !== undefined ? [judged.scores[i]!] : []));
      for (const y of yes) for (const n of no) pairs.push(y > n ? 1 : y === n ? 0.5 : 0);
    }
  }
  const ranking = pairs.reduce((a, b) => a + b, 0) / pairs.length;
  console.log(model, { letIn, missed, unscored, ranking: Number(ranking.toFixed(3)) }, wrong);
  return { letIn, missed, unscored, ranking };
}

const negatives = labelled.filter((l) => !l.whole_home).length;
const positives = labelled.length - negatives;

describe.skipIf(!has("CF_ACCOUNT_ID", "CF_AI_TOKEN"))("the ad check on labelled live ads", () => {
  // Not yet measured: these are the bar the check must clear before its figures are trusted, not a record of what it does.
  it("clef turns away nearly every ad that is not a home, and keeps nearly every home", async () => {
    const r = await score(WorkersAiModel.Clef);
    expect(r.unscored).toBe(0);
    expect(r.letIn).toBeLessThanOrEqual(Math.ceil(negatives * 0.05));
    expect(r.missed).toBeLessThanOrEqual(Math.ceil(positives * 0.05));
    expect(r.ranking).toBeGreaterThan(0.95);
  });

  it("clef_flash is good enough to stand in", async () => {
    const r = await score(WorkersAiModel.ClefFlash);
    expect(r.letIn).toBeLessThanOrEqual(Math.ceil(negatives * 0.15));
    expect(r.ranking).toBeGreaterThan(0.85);
  });
});
