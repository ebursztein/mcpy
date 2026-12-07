/** realestate_fr_property on the recorded network: one answer, every section, each source failing alone. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CacheStatus, FrHomeType, FrRule, Hazard, PlacePrecision, RiskLevel, RuleStatus, SaleMatch, Section, SectionStatus, type FrPropertyResult } from "mcpy";
import { mentionsProvider, fakePages, fixture, page } from "../helpers.js";
import { ADDRESS, codeOf, EMPTY_TABLE, frSdk } from "../realestate-fr.js";

beforeEach(() => void vi.useFakeTimers({ now: new Date("2026-11-29T12:00:00Z"), toFake: ["Date"] }));
afterEach(() => void vi.useRealTimers());

const FLAT = { address: ADDRESS, property_type: FrHomeType.Apartment, area_m2: 57.9, rooms: 3, asking_price_eur: 850_000 } as const;
const cover = (r: FrPropertyResult, s: Section) => r.coverage.find((c) => c.section === s)!;

describe("a flat with its address and area", () => {
  it("answers every section from every source, in one call, at no cost", async () => {
    const { mcpy } = frSdk();
    const r = await mcpy.realestate.frProperty(FLAT);
    expect(r.place).toMatchObject({ label: "13 Rue de l'Arsenal 75004 Paris", precision: PlacePrecision.Address, citycode: "75104", department: "75", parcel_id: "75104000AR0010", parcel_area_m2: 626 });
    expect(r.facts.energy_class).toEqual({ value: "E", source: "energy_diagnosis" });
    expect(r.facts.living_area_m2).toEqual({ value: 57.9, source: "caller" });
    expect(r.building).toMatchObject({ dwellings: 30, levels: 7, wall_insulated: false, historic_perimeter: true, condominium: { lots: 47, dwelling_lots: 29, manager_mandate_active: false, manager_mandate_ends: "2026-06-30" } });
    expect(r.risks!.exposed.find((x) => x.hazard === Hazard.Flood)!.town_level).toBe(RiskLevel.Present);
    expect(r.risks!.clear).toContain(Hazard.Avalanche);
    expect(r.planning!.zones).toEqual([{ code: "UG", kind: "urban", label: "Zone urbaine générale" }]);
    expect(r.planning!.constraints.find((c) => c.kind === "historic_monument")!.names).toContain("Hôtel de Launay");
    expect(r.coverage.map((c) => c.status)).not.toContain(SectionStatus.Unavailable);
    expect(r.meta).toMatchObject({ cache: CacheStatus.Miss, cost_usd: 0 });
    expect(mentionsProvider(r)).toBe(false);
    expect(JSON.stringify(r).length).toBeLessThan(50_000);
  });

  it("values it from like-for-like deeds: one estimate, its range and its evidence", async () => {
    const { value } = await frSdk().mcpy.realestate.frProperty(FLAT);
    const perM2 = value.price_per_m2!;
    expect(perM2.low).toBeLessThan(perM2.value);
    expect(perM2.value).toBeLessThan(perM2.high);
    expect(value.estimate!.value).toBe(Math.round(perM2.value * 57.9));
    expect(perM2.as_of).toBe("2026-06");
    for (const c of value.comparables) expect(Math.abs(c.area_m2! / 57.9 - 1)).toBeLessThanOrEqual(0.25);
    expect(value.subject_asking_vs_estimate_pct).toBeCloseTo((850_000 / value.estimate!.value - 1) * 100, 0);
    expect(value.market).toMatchObject({ area: "Paris 4e Arrondissement", as_of: "2026-06" });
  });

  it("bounds the rent by the legal cap of its zone, era and rooms", async () => {
    const { rent } = await frSdk().mcpy.realestate.frProperty(FLAT);
    expect(rent.cap).toMatchObject({ in_force: true, zone: "2", valid_until: "2027-06-30" });
    const cap = rent.cap!.unfurnished_per_m2!;
    expect(cap.low).toBe(cap.high);
    expect(rent.cap!.unfurnished_eur_month).toBe(Math.round(cap.low * 57.9));
    expect(rent.unfurnished_per_m2!.evidence).toBeLessThan(100);
    expect(rent.gross_yield_pct).toBeGreaterThan(0);
  });

  it("states the rules with their dates, and a pending repeal as pending", async () => {
    const { rules } = await frSdk().mcpy.realestate.frProperty(FLAT);
    const of = (rule: FrRule) => rules.find((x) => x.rule === rule);
    expect(of(FrRule.EnergyRentalBan)).toMatchObject({ status: RuleStatus.Upcoming, from: "2034-01-01" });
    expect(of(FrRule.EnergyRentalBan)!.detail).toMatch(/not law/);
    expect(of(FrRule.RentCap)).toMatchObject({ status: RuleStatus.Applies, until: "2028-11-24" });
    expect(of(FrRule.LeadDiagnosis)!.status).toBe(RuleStatus.Applies);
    expect(of(FrRule.CondominiumManager)).toMatchObject({ from: "2026-06-30" });
  });

  it("lists the parcel's past sales without claiming a neighbour's as its own", async () => {
    const { history } = await frSdk().mcpy.realestate.frProperty(FLAT);
    expect(history.length).toBeGreaterThan(0);
    for (const s of history) expect(s.match).toBe(Math.abs(s.area_m2! - 57.9) <= 1.5 ? SaleMatch.LikelyThisHome : SaleMatch.SameParcel);
  });

  it("is cached part by part: another flat of the building asks only what is its own", async () => {
    const { mcpy, calls } = frSdk();
    await mcpy.realestate.frProperty(FLAT);
    const before = calls.length;
    expect((await mcpy.realestate.frProperty(FLAT)).meta.cache).toBe(CacheStatus.Hit);
    expect(calls).toHaveLength(before);
    await mcpy.realestate.frProperty({ ...FLAT, area_m2: 95.4, rooms: 4 });
    for (const { url } of calls.slice(before)) expect(url).toMatch(/realEstateAds|suggest|5e3b28a4/);
  });
});

describe("current ads", () => {
  it("are a sample that does not depend on price: without a sort the source gives the cheapest first", async () => {
    const { mcpy, calls } = frSdk();
    await mcpy.realestate.frProperty(FLAT);
    const asked = calls.filter((c) => c.url.includes("realEstateAds.json")).map((c) => JSON.parse(new URL(c.url).searchParams.get("filters")!) as Record<string, unknown>);
    expect(asked).toHaveLength(2);
    for (const filters of asked) expect(filters).toMatchObject({ sortBy: "publicationDate", sortOrder: "desc" });
  });
});

describe("what is missing is said", () => {
  it.each([
    [/data\.ademe\.fr/, Section.Facts],
    [/bdnb/, Section.Building],
    [/georisques/, Section.Risks],
    [/wfs/, Section.Planning],
    [/mutations/, Section.Value],
    [/mutations/, Section.History],
    [/tabular-api.*(55b|14a|5e3)/, Section.Rent],
  ])("a failing source (%s) marks %s and fails nothing else", async (url, section) => {
    const r = await frSdk([[url, 500]]).mcpy.realestate.frProperty(FLAT);
    expect([SectionStatus.Partial, SectionStatus.Unavailable]).toContain(cover(r, section).status);
    expect(cover(r, section).reasons!.join()).toMatch(/did not (all )?answer/);
    expect(r.place.label).toContain("Arsenal");
  });

  it("without an area: prices per m², no amount, and what to pass", async () => {
    const r = await frSdk().mcpy.realestate.frProperty({ address: ADDRESS });
    expect(r.facts.property_type).toEqual({ value: FrHomeType.Apartment, source: "energy_diagnosis" });
    expect(r.facts.energy_class).toBeUndefined();
    expect(r.value.price_per_m2!.confidence).toBe("low");
    expect(r.value.estimate).toBeUndefined();
    expect(cover(r, Section.Value).reasons!.join()).toMatch(/pass area_m2/);
  });

  it("where rents are controlled but no order covers today, it says so and gives no cap", async () => {
    const r = await frSdk([[/aa1212cb/, EMPTY_TABLE]]).mcpy.realestate.frProperty(FLAT);
    expect(r.rent.cap).toMatchObject({ in_force: false });
    expect(r.rent.cap!.unfurnished_per_m2).toBeUndefined();
    expect(r.rules.find((x) => x.rule === FrRule.RentCap)!.status).toBe(RuleStatus.MayApply);
  });

  it("Alsace-Moselle publishes no sales: unavailable, never an empty market", async () => {
    const strasbourg = fixture("realestate-fr/ban.json").replaceAll("75104", "67482");
    const { mcpy, calls } = frSdk([[/geocodage/, strasbourg]]);
    const r = await mcpy.realestate.frProperty(FLAT);
    expect(cover(r, Section.Value)).toMatchObject({ status: SectionStatus.Unavailable });
    expect(cover(r, Section.Value).reasons!.join()).toMatch(/not published for département 67/);
    expect(calls.some((c) => c.url.includes("dvf-api"))).toBe(false);
  });

  it("refuses a town, an unknown address, other sites and half a point", async () => {
    const { mcpy } = frSdk([[/geocodage/, fixture("realestate-fr/ban.json").replaceAll('"housenumber","id"', '"x","id"').replace(/"type":\s*"housenumber"/g, '"type":"municipality"')]]);
    expect(await codeOf(mcpy.realestate.frProperty({ address: "Paris 4e" }))).toMatch(/invalid_input.*is a town/);
    const none = frSdk([[/geocodage/, JSON.stringify({ features: [] })]]).mcpy;
    expect(await codeOf(none.realestate.frProperty({ address: "nowhere at all" }))).toMatch(/not_found/);
    expect(await codeOf(none.realestate.frProperty({ url: "https://www.leboncoin.fr/ad/ventes/1" }))).toMatch(/invalid_input.*bienici\.com/);
    expect(await codeOf(none.realestate.frProperty({ lat: 48.8 }))).toMatch(/invalid_input.*lat and lon/);
    expect(await codeOf(none.realestate.frProperty({}))).toMatch(/invalid_input/);
  });
});

describe("a listing url", () => {
  const ad = (JSON.parse(fixture("realestate-fr/bienici-buy.json")) as { realEstateAds: { id: string; price: number; surfaceArea: number }[] }).realEstateAds[7]!;
  const route = [/realEstateAd\.json/, JSON.stringify(ad)] as const;

  it("gives the ad's facts and compares around its blurred position, never reading the building there", async () => {
    const { mcpy, calls } = frSdk([route]);
    const r = await mcpy.realestate.frProperty({ url: `https://www.bienici.com/annonce/vente/paris-4e/${ad.id}?q=1` });
    expect(r.listing).toMatchObject({ price_eur: ad.price, transaction: "sale" });
    expect(r.facts.living_area_m2).toEqual({ value: ad.surfaceArea, source: "listing" });
    expect(r.place.precision).toBe(PlacePrecision.Nearby);
    expect(r.place.parcel_id).toBeUndefined();
    expect(calls.some((c) => /bdnb|ademe/.test(c.url))).toBe(false);
    expect(cover(r, Section.Building).status).toBe(SectionStatus.Unavailable);
    expect(["medium", "low"]).toContain(r.value.price_per_m2!.confidence);
  });

  it("with the address too: the address places it, the ad adds its facts and its price is judged", async () => {
    const r = await frSdk([route]).mcpy.realestate.frProperty({ url: `https://www.bienici.com/annonce/${ad.id}`, address: ADDRESS });
    expect(r.place.parcel_id).toBe("75104000AR0010");
    expect(r.value.subject_asking_vs_estimate_pct).toBeDefined();
  });

  it("says when it is gone", async () => {
    expect(await codeOf(frSdk([[/realEstateAd\.json/, 404]]).mcpy.realestate.frProperty({ url: "https://www.bienici.com/annonce/ag-1" }))).toMatch(/not_found.*no longer published/);
  });

  it("reads a page through the page sources and shows no contact", async () => {
    const pages = [fakePages("direct", page({ url: "https://www.pap.fr/annonces/maison-r465202305", content: fixture("realestate-fr/pap.md") }))];
    const town = JSON.stringify({ features: [{ geometry: { coordinates: [0.73, 43.07] }, properties: { id: "31246", label: "Labarthe-Rivière", score: 0.9, type: "municipality", postcode: "31800", citycode: "31246", city: "Labarthe-Rivière" } }] });
    const r = await frSdk([[/geocodage/, town], [/dvf-api/, JSON.stringify({ data: [] })], [/da44ea17/, EMPTY_TABLE]], pages).mcpy.realestate.frProperty({ url: "https://www.pap.fr/annonces/maison-saint-gaudens-r465202305" });
    expect(r.listing).toMatchObject({ price_eur: 239_000, published: "2026-11-26", days_listed: 3 });
    expect(r.facts).toMatchObject({ property_type: { value: "house" }, living_area_m2: { value: 147 }, land_area_m2: { value: 1_880 } });
    expect(r.facts.elevator).toBeUndefined();
    expect(r.place.precision).toBe(PlacePrecision.Town);
    expect(r.value.estimate).toBeUndefined();
    expect(JSON.stringify(r)).not.toContain("00 00 00");
  });
});
