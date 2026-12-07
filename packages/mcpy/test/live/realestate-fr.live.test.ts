/** realestate_fr_property against the real registers, through the public SDK. Keyless and free. */

import { describe, expect, it } from "vitest";
import { createMcpy, LayeredCache, Section, SectionStatus } from "mcpy";
import { ademe, ban, bdnb, bienici, cadastre, carteLoyers, dvf, georisques, gpu, rentCapsFr, rnic } from "mcpy/providers";

const mcpy = createMcpy({ cache: new LayeredCache(), realEstateFr: [ban(), cadastre(), bdnb(), rnic(), ademe(), dvf(), georisques(), gpu(), carteLoyers(), rentCapsFr(), bienici()] });

describe("realestate_fr_property (live)", () => {
  it("answers every section for a Paris flat", async () => {
    const r = await mcpy.realestate.frProperty({ address: "13 rue de l'Arsenal 75004 Paris", property_type: "apartment", area_m2: 57.9, rooms: 3 });
    expect(r.coverage.filter((c) => c.status === SectionStatus.Unavailable)).toEqual([]);
    expect(r.value.estimate!.value).toBeGreaterThan(300_000);
    expect(r.value.estimate!.value).toBeLessThan(1_500_000);
    expect(r.rent.cap!.territory).toBe("Paris");
    expect(r.history.length).toBeGreaterThan(0);
  });

  it("values a house outside the big cities", async () => {
    const r = await mcpy.realestate.frProperty({ lat: 48.0005, lon: 0.1985, property_type: "house", area_m2: 100, rooms: 4 });
    expect(r.value.price_per_m2!.value).toBeGreaterThan(500);
    expect(r.rent.unfurnished!.value).toBeGreaterThan(300);
  });

  it("says where sales are not published", async () => {
    const r = await mcpy.realestate.frProperty({ address: "5 place Kléber 67000 Strasbourg", property_type: "apartment", area_m2: 60 });
    expect(r.coverage.find((c) => c.section === Section.Value)!.status).toBe(SectionStatus.Unavailable);
    expect(r.risks).toBeDefined();
  });
});
