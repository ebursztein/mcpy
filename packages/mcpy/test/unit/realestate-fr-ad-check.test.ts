/** Current ads checked by a decision model: a cellar filed as a flat leaves the asking prices, and nothing breaks without a model. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FrHomeType, Section } from "mcpy";
import type { DecisionProvider, DecisionRequest } from "mcpy/providers";
import { fixture } from "../helpers.js";
import { ADDRESS, frSdk, type Override } from "../realestate-fr.js";

beforeEach(() => void vi.useFakeTimers({ now: new Date("2026-11-29T12:00:00Z"), toFake: ["Date"] }));
afterEach(() => void vi.useRealTimers());

const FLAT = { address: ADDRESS, property_type: FrHomeType.Apartment, area_m2: 57.9, rooms: 3 } as const;
/** 107 m from the home and of its size: an ad every figure would take. */
const CELLAR_ID = "iad-france-2079436";

/** The recorded sale ads, one of them a cellar as Bien'ici files them, in its HTML. */
function withCellar(): Override {
  const body = JSON.parse(fixture("realestate-fr/bienici-buy.json")) as { realEstateAds: Record<string, unknown>[] };
  for (const ad of body.realEstateAds) {
    ad["description"] = ad["id"] === CELLAR_ID ? "<p>Quartier Saint-Paul, au 1er sous-sol&nbsp;: cave d&#39;environ 16 m²<br>Accès sécurisé.</p>" : "Appartement lumineux, parquet, cuisine équipée.";
  }
  return [/realEstateAds\.json(?!.*%22rent%22)/, JSON.stringify(body)];
}

type Ads = Record<string, { text?: string }>;
function model(opts: { fail?: boolean } = {}) {
  const requests: DecisionRequest[] = [];
  const provider: DecisionProvider = {
    id: "fake",
    costPerCall: 0.001,
    decide: vi.fn(async (req: DecisionRequest) => {
      requests.push(req);
      if (opts.fail) throw new Error("down");
      const ads = (req.state as { ads: Ads }).ads;
      return Object.fromEntries(Object.keys(req.questions).map((id) => [id, { type: "yes_no" as const, probability: /\bcave\b/i.test(ads[id]!.text ?? "") ? 0.03 : 0.96 }]));
    }),
  };
  return { provider, requests };
}

const run = (decisions: DecisionProvider[] = []) => frSdk([withCellar()], [], decisions).mcpy.realestate.frProperty(FLAT);
const reasons = (r: Awaited<ReturnType<typeof run>>, s: Section) => r.coverage.find((c) => c.section === s)!.reasons ?? [];

describe("current ads checked by a decision model", () => {
  it("leaves out the cellar and says so in the asking price's method", async () => {
    const plain = await run();
    const { provider } = model();
    const checked = await run([provider]);
    expect(checked.value.asking_price_per_m2!.evidence).toBe(plain.value.asking_price_per_m2!.evidence - 1);
    expect(checked.value.asking_price_per_m2!.method).toContain("1 ad nearby that was not a whole home on market terms left out");
    expect(plain.value.asking_price_per_m2!.method).not.toContain("left out");
    // Recorded sales are untouched: only ads are checked.
    expect(checked.value.price_per_m2).toEqual(plain.value.price_per_m2);
  });

  it("shows the model the ad's own words, plain, and asks the sale question of sale ads and the rent one of rentals", async () => {
    const { provider, requests } = model();
    await run([provider]);
    const sale = requests.find((r) => JSON.stringify(r.questions).includes("viager"))!;
    const ads = Object.values((sale.state as { ads: Ads }).ads);
    expect(ads.map((a) => a.text)).toContain("Quartier Saint-Paul, au 1er sous-sol : cave d'environ 16 m² Accès sécurisé.");
    expect(Object.values(sale.questions)[0]).toEqual({ type: "yes_no", ask: expect.stringMatching(/^Is ad A0 the sale of a whole flat to live in/) });
    expect(requests.some((r) => JSON.stringify(r.questions).includes("the rental of a whole flat"))).toBe(true);
    // Only ads that could enter a figure are asked about: never more than were fetched near the home.
    expect(ads.length).toBeLessThan(25);
  });

  it("keeps every ad and says the check failed when the model does not answer", async () => {
    const plain = await run();
    const checked = await run([model({ fail: true }).provider]);
    expect(checked.value.asking_price_per_m2).toEqual(plain.value.asking_price_per_m2);
    expect(reasons(checked, Section.Value)).toContain("current ads could not all be checked for cellars, parking spaces and life annuities");
    expect(reasons(plain, Section.Value)).not.toContain("current ads could not all be checked for cellars, parking spaces and life annuities");
  });

  it("costs what the model costs, and nothing without one", async () => {
    expect((await run()).meta.cost_usd).toBe(0);
    expect((await run([model().provider])).meta.cost_usd).toBeGreaterThan(0);
  });
});
