/** The pieces of realestate_fr_property: estimates, indices, energy matching, ad pages, rent zones, deeds. */

import { describe, expect, it } from "vitest";
import { FrHomeType, ValueBasis } from "mcpy";
import type { RealEstateFrProvider } from "mcpy/providers";
import { locate } from "../../src/providers/ademe/index.js";
import { collapseDeeds, DeedRowSchema } from "../../src/providers/dvf/deeds.js";
import { objectsOf } from "../../src/providers/json-rows.js";
import { distanceToRings, inPolygon } from "../../src/providers/geo.js";
import { repairMojibake } from "../../src/providers/realestate-fr-read.js";
import { settle, within } from "../../src/services/realestate/facts.js";
import { frenchNumber, readPap, readSeloger, recognizeAd } from "../../src/services/realestate/fr/ad-pages.js";
import { comparables } from "../../src/services/realestate/fr/comparables.js";
import { currentHomes, diagnosedYear, matchDiagnosis } from "../../src/services/realestate/fr/diagnoses.js";
import { PriceIndex } from "../../src/services/realestate/fr/price-index.js";
import { rentCapOf } from "../../src/services/realestate/fr/rent-cap.js";
import { rulesFor } from "../../src/services/realestate/fr/rules.js";
import { similarAds } from "../../src/services/realestate/fr/value.js";
import { effectiveCount, estimateFrom, weightedQuantile } from "../../src/services/realestate/stats.js";
import { fixture } from "../helpers.js";

type Sale = Awaited<ReturnType<NonNullable<RealEstateFrProvider["sales"]>>>[number];
type Diagnosis = Awaited<ReturnType<NonNullable<RealEstateFrProvider["diagnoses"]>>>[number];

describe("estimates", () => {
  it("weigh evidence, refuse anecdotes, and say low when it is scattered", () => {
    expect(weightedQuantile([{ value: 1, weight: 1 }, { value: 3, weight: 1 }], 0.5)).toBe(2);
    expect(weightedQuantile([{ value: 1, weight: 98 }, { value: 100, weight: 2 }], 0.5)).toBeLessThan(5);
    expect(weightedQuantile([], 0.5)).toBeUndefined();
    expect(effectiveCount([{ value: 1, weight: 1_000 }, { value: 2, weight: 1 }])).toBeCloseTo(1, 1);
    const about = { basis: [ValueBasis.RecordedSale], method: "m" };
    expect(estimateFrom([1, 2].map((value) => ({ value, weight: 1 })), about)).toBeUndefined();
    const steady = Array.from({ length: 20 }, (_, i) => ({ value: 100 + i, weight: 1 }));
    expect(estimateFrom(steady, about)!.confidence).toBe("high");
    expect(estimateFrom(steady.map((s, i) => ({ ...s, value: 10 + i * 20 })), about)!.confidence).toBe("low");
  });

  it("one value per fact, the first source's, naming those that disagree", () => {
    expect(settle([{ source: "caller", value: undefined }, { source: "energy_diagnosis", value: 58 }, { source: "listing", value: 59 }], within(1.5))).toEqual({ value: 58, source: "energy_diagnosis" });
    expect(settle([{ source: "energy_diagnosis", value: 58 }, { source: "listing", value: 65 }], within(1.5))!.conflicts).toEqual([{ value: 65, source: "listing" }]);
  });
});

describe("the price index", () => {
  const months = (from: number, to: number, perM2: (i: number) => number, sales = 20) => Array.from({ length: to - from }, (_, i) => ({ month: `${2024 + Math.floor((from + i) / 12)}-${String(((from + i) % 12) + 1).padStart(2, "0")}`, apartment: { sales, medianPerM2: perM2(from + i) } }));
  it("brings an old price to the latest month, and is unusable on too few sales", () => {
    const rising = new PriceIndex("X", months(0, 24, (i) => 1_000 + i * 10), FrHomeType.Apartment);
    expect(rising.latestMonth).toBe("2025-12");
    expect(rising.factor("2024-04-15")).toBeGreaterThan(1.1);
    expect(rising.factor("2025-12-15")).toBeCloseTo(1, 2);
    expect(rising.factor("2010-01-01")).toBe(1);
    expect(rising.changePct(12)).toBeGreaterThan(0);
    expect(new PriceIndex("X", months(0, 24, () => 1_000, 2), FrHomeType.Apartment).usable).toBe(false);
    expect(new PriceIndex("X", [], FrHomeType.House).latestMonth).toBeUndefined();
  });
});

describe("comparables", () => {
  const sale = (over: Partial<Sale>): Sale => ({ id: Math.random().toString(), date: "2026-05-01", armsLength: true, priceEur: 500_000, address: "a", parcelId: "p", lat: 48.85, lon: 2.35, apartments: 1, houses: 0, commercial: 0, areaM2: 50, areaBasis: "carrez", ...over });
  const subject = { point: { lat: 48.85, lon: 2.35 }, type: FrHomeType.Apartment, areaM2: 50 };
  const used = (sales: Sale[]) => comparables(subject, sales, undefined, new Date("2026-11-29")).used;
  it("keeps arm's-length sales of one home alike, nearby and recent, and drops nominal prices", () => {
    const good = [sale({}), sale({ priceEur: 520_000 }), sale({ priceEur: 480_000 })];
    const bad = [sale({ armsLength: false }), sale({ apartments: 2 }), sale({ commercial: 1 }), sale({ areaM2: 90 }), sale({ date: "2019-01-01" }), sale({ lat: 48.95 }), sale({ priceEur: 1 }), sale({ priceEur: 60_000 }), sale({ houses: 1, apartments: 0 }), sale({ lat: undefined })];
    expect(used([...good, ...bad])).toHaveLength(3);
    expect(used([])).toEqual([]);
  });
});

describe("ads compared with sales", () => {
  const ad = (over: object) => ({ id: Math.random().toString(), url: "u", transaction: "sale" as const, type: FrHomeType.Apartment, priceEur: 300_000, areaM2: 50, lat: 48.85, lon: 2.35, precisionM: 50, ...over });
  const subject = { point: { lat: 48.85, lon: 2.35 }, type: FrHomeType.Apartment, areaM2: 50 };
  it("stand on the same ground: not a kilometre away, nor placed by their town", () => {
    const ads = [ad({}), ad({ priceEur: 310_000 }), ad({}), ad({ priceEur: 1, lat: 48.86 }), ad({ priceEur: 2, lat: undefined }), ad({ priceEur: 3, precisionM: 1_000 }), ad({ priceEur: 4, precisionM: undefined }), ad({ id: "own", priceEur: 5 }), ad({ priceEur: 6, type: FrHomeType.House })];
    expect(similarAds(subject, ads, 300, "own").map((a) => a.priceEur)).toEqual([300_000, 310_000]);
  });
});

describe("deeds", () => {
  const row = (over: Record<string, unknown>) => DeedRowSchema.parse({ id_mutation: "m", date_mutation: "2025-01-03", numero_disposition: 1, nature_mutation: "Vente", valeur_fonciere: 300_000, id_parcelle: "p", type_local: "Appartement", surface_reelle_bati: 50, nombre_pieces_principales: 2, lot1_numero: "1", lot1_surface_carrez: 49.5, longitude: 2, latitude: 48, ...over });
  it("make one sale of a flat and its cellar, counting a repeated block once", () => {
    const [s] = collapseDeeds([row({}), row({}), row({ type_local: "Dépendance", surface_reelle_bati: 0, lot1_numero: "2", lot1_surface_carrez: null })]);
    expect(s).toMatchObject({ apartments: 1, commercial: 0, areaM2: 49.5, areaBasis: "carrez", priceEur: 300_000, rooms: 2 });
  });
  it("use the built area when the Carrez one measures something else, and add prices only when they differ", () => {
    expect(collapseDeeds([row({ lot1_surface_carrez: 12 })])[0]).toMatchObject({ areaM2: 50, areaBasis: "built" });
    expect(collapseDeeds([row({}), row({ numero_disposition: 2, lot1_numero: "9" })])[0]!.priceEur).toBe(300_000);
    expect(collapseDeeds([row({}), row({ numero_disposition: 2, lot1_numero: "9", valeur_fonciere: 100_000 })])[0]!.priceEur).toBe(400_000);
    expect(collapseDeeds([row({ type_local: "Dépendance" })])).toEqual([]);
    expect(collapseDeeds([row({ nature_mutation: "Echange" })])[0]!.armsLength).toBe(false);
  });
});

describe("energy diagnoses", () => {
  const d = (over: Partial<Diagnosis>): Diagnosis => ({ id: "x", date: "2025-01-01", wholeBuilding: false, areaM2: 50, ...over });
  it("a flat's is the only one of its area and floor; a doubt is no match", () => {
    expect(matchDiagnosis([d({})], { areaM2: 51 }).own).toBeDefined();
    expect(matchDiagnosis([d({}), d({ floor: 3 })], { areaM2: 50 }).reason).toMatch(/pass floor/);
    expect(matchDiagnosis([d({ floor: 2 }), d({ floor: 3 })], { areaM2: 50, floor: 3 }).own!.floor).toBe(3);
    expect(matchDiagnosis([d({})], { areaM2: 60 }).own).toBeUndefined();
    expect(matchDiagnosis([d({})], { type: FrHomeType.House }).own).toBeDefined();
    expect(currentHomes([d({ date: "2022-01-01", energyClass: "F" }), d({ energyClass: "D" }), d({ wholeBuilding: true })])).toHaveLength(1);
  });
  it("the year is one a record states, never the middle of two", () => {
    expect(diagnosedYear([d({ constructionYear: 1892 }), d({ constructionYear: 1948 })])).toBeUndefined();
    expect(diagnosedYear([d({ constructionYear: 1892 }), d({ constructionYear: 1892 }), d({ constructionYear: 1948 })])).toBe(1892);
  });
  it("read the floor and door diagnosticians type", () => {
    expect(locate("5ème Etage; Porte droite")).toEqual({ floor: 5, door: "right" });
    expect(locate("Etage : 5")).toEqual({ floor: 5 });
    expect(locate("RDC gauche")).toEqual({ floor: 0, door: "left" });
    expect(locate("Bâtiment B")).toEqual({});
  });
});

describe("ad pages", () => {
  it("recognize one ad on a portal, and nothing else", () => {
    expect(recognizeAd("https://www.bienici.com/annonce/vente/paris/x/ag-12?q=1")).toMatchObject({ portal: "bienici", id: "ag-12" });
    expect(recognizeAd("https://www.pap.fr/annonces/maison-r465202305")).toMatchObject({ portal: "pap", id: "r465202305" });
    expect(recognizeAd("https://www.seloger.com/annonce/achat/rhone-69/lyon-69000/26SXZAJJQL83#x")).toMatchObject({ portal: "seloger", url: "https://www.seloger.com/annonce/achat/rhone-69/lyon-69000/26SXZAJJQL83" });
    for (const other of ["https://www.pap.fr/annonce/vente-maisons", "https://www.seloger.com/annonce/achat", "https://www.pap.fr.evil.com/annonces/a-r1", "https://www.pap.fr:8443/annonces/a-r1"]) expect(recognizeAd(other)).toBeUndefined();
  });
  it("read the facts a page states and only those", () => {
    const seloger = readSeloger({ portal: "seloger", id: "1", url: "u" }, fixture("realestate-fr/seloger.md"), "Appartement à vendre T3/F3 47 m² 149900 € La Villette Lyon (69003)")!;
    expect(seloger).toMatchObject({ transaction: "sale", type: "apartment", priceEur: 149_900, areaM2: 47, rooms: 3, bedrooms: 2, floor: 0, energyClass: "E", emissionsClass: "D", constructionYear: 1993, feesEurYear: 1_240, elevator: true, balcony: false, cellar: true, city: "Lyon", postcode: "69003" });
    expect(seloger.parking).toBeUndefined();
    const pap = readPap({ portal: "pap", id: "1", url: "u" }, fixture("realestate-fr/pap.md"))!;
    expect(pap).toMatchObject({ type: "house", priceEur: 239_000, areaM2: 147, landM2: 1_880, rooms: 4, bedrooms: 3, city: "Labarthe-Rivière", postcode: "31800", published: "2026-11-26" });
    expect(pap.cellar).toBeUndefined();
    expect(readPap({ portal: "pap", id: "1", url: "u" }, "Just a page")).toBeUndefined();
    expect(readSeloger({ portal: "seloger", id: "1", url: "u" }, "Just a page", undefined)).toBeUndefined();
    expect([frenchNumber("1.880"), frenchNumber("41,21"), frenchNumber("240 000"), frenchNumber("x")]).toEqual([1_880, 41.21, 240_000, undefined]);
  });
});

describe("rent caps and rules", () => {
  const rows = [1945, undefined].flatMap((builtUntil, i) => [false, true].map((furnished) => ({ from: "2026-07-01", until: "2027-06-30", rooms: 4, builtUntil, builtFrom: i ? 1991 : undefined, furnished, maxPerM2: 30 + i + (furnished ? 5 : 0) })));
  const town = { territory: "paris", name: "Paris", zones: ["1"] };
  it("one amount when the home leaves no choice of row, a range otherwise", () => {
    expect(rentCapOf(town, "1", rows, { areaM2: 100, rooms: 6, year: 1900 })).toMatchObject({ in_force: true, unfurnished_per_m2: { low: 30, high: 30 }, unfurnished_eur_month: 3_000, furnished_eur_month: 3_500 });
    const unsure = rentCapOf(town, "1", rows, { areaM2: 100, rooms: 6 });
    expect(unsure.unfurnished_per_m2).toEqual({ low: 30, high: 31 });
    expect(unsure.unfurnished_eur_month).toBeUndefined();
  });
  it("the energy calendar differs overseas, and an electric home's class may improve", () => {
    const facts = { energy_class: { value: "G" as const, source: "energy_diagnosis" as const }, heating_energy: { value: "electricity" as const, source: "energy_diagnosis" as const }, energy_diagnosis_date: { value: "2025-06-01", source: "energy_diagnosis" as const } };
    const at = (department: string) => rulesFor({ department, facts, today: "2026-11-29" });
    expect(at("75").find((r) => r.rule === "energy_rental_ban")).toMatchObject({ status: "applies", from: "2025-01-01" });
    expect(at("974").find((r) => r.rule === "energy_rental_ban")).toMatchObject({ status: "upcoming", from: "2028-01-01" });
    expect(at("75").filter((r) => r.rule === "energy_class_may_improve").map((r) => r.status)).toEqual(["applies", "upcoming"]);
  });
});

describe("a big array read row by row", () => {
  it("parses each object, braces and quotes in text included, and refuses a cut answer", () => {
    expect([...objectsOf('{"data": [{"a": "x } \\" ]"}, {"b": {"c": 1}}]}')]).toEqual([{ a: 'x } " ]' }, { b: { c: 1 } }]);
    expect([...objectsOf('{"data": []}')]).toEqual([]);
    expect(() => [...objectsOf('{"data": [{"a": 1}, {"b"')]).toThrow(SyntaxError);
    expect(() => [...objectsOf("<html>")]).toThrow(SyntaxError);
  });
});

describe("geometry and text", () => {
  const square = [[[0, 0], [0.01, 0], [0.01, 0.01], [0, 0.01], [0, 0]]] as [number, number][][];
  it("tells inside from outside and how far", () => {
    expect(inPolygon({ lat: 0.005, lon: 0.005 }, square)).toBe(true);
    expect(distanceToRings({ lat: 0.005, lon: 0.005 }, square)).toBe(0);
    expect(distanceToRings({ lat: 0.005, lon: 0.011 }, square)).toBeCloseTo(111, 0);
  });
  it("repairs text decoded as Latin-1, and leaves the rest", () => {
    expect(repairMojibake("HÃ´tel de Launay")).toBe("Hôtel de Launay");
    expect(repairMojibake("Hôtel €")).toBe("Hôtel €");
  });
});
