/**
 * realestate_fr_property: everything about one home in France, in one answer.
 * The place is settled first; every other question is asked at once, each
 * failing alone; then one value is settled per fact and per figure.
 */

import type { CallScope, Engine, Served } from "../../../engine/engine.js";
import type { FoundAd } from "../../../providers/realestate-fr-types.js";
import { RiskLevel, Section, type Coverage } from "../../../schemas-realestate.js";
import { FrPropertyResultSchema, FrHomeType, PlacePrecision, Transaction, type FrListing, type FrPlanning, type FrPropertyQuery, type FrPropertyResult, type FrRisks } from "../../../schemas-realestate-fr.js";
import type { FoundPlanning, FoundRisk } from "../../../providers/realestate-fr-types.js";
import { CoverageNotes } from "../coverage.js";
import { checkAds } from "./ad-check.js";
import { FARTHEST_RING_M, pastSales, type Subject } from "./comparables.js";
import { currentHomes, matchDiagnosis } from "./diagnoses.js";
import { adsAround, capAround, pricesAround, readAd, salesAround, segmentOf } from "./gather.js";
import { FrSources, Parts, pointId } from "./parts.js";
import { locate, parcelOf, placeRow, type Located } from "./place.js";
import { pickIndex } from "./price-index.js";
import { rentCapOf } from "./rent-cap.js";
import { ADS_WITHIN_M, rentOf } from "./rent.js";
import { rulesFor } from "./rules.js";
import { buildingOf, factsOf, homeType } from "./subject.js";
import { valueOf } from "./value.js";

const DAY_MS = 86_400_000;
const MAX_CONSTRAINT_NAMES = 5;
const AD_CHECK_FAILED = "current ads could not all be checked for cellars, parking spaces and life annuities";

function risksOf(found: readonly FoundRisk[]): FrRisks {
  const concerned = (r: FoundRisk) => r.address !== RiskLevel.None || r.town !== RiskLevel.None;
  return {
    exposed: found.filter(concerned).map((r) => ({ hazard: r.hazard, level: r.address, town_level: r.town, ...(r.detail ? { detail: r.detail } : {}) })),
    clear: found.filter((r) => !concerned(r)).map((r) => r.hazard),
  };
}

function planningOf(found: FoundPlanning): FrPlanning {
  const kinds = [...new Set(found.constraints.map((c) => c.kind))];
  return {
    zones: found.zones.map((z) => ({ code: z.code, kind: z.kind, ...(z.label ? { label: z.label } : {}) })),
    constraints: kinds.map((kind) => {
      const names = [...new Set(found.constraints.flatMap((c) => (c.kind === kind && c.name ? [c.name] : [])))];
      return { kind, count: found.constraints.filter((c) => c.kind === kind).length, names: names.slice(0, MAX_CONSTRAINT_NAMES) };
    }),
  };
}

function listingOf(ad: FoundAd, today: Date): FrListing {
  return {
    url: ad.url,
    transaction: ad.transaction,
    ...(ad.priceEur ? { price_eur: ad.priceEur } : {}),
    ...(ad.priceEur && ad.areaM2 ? { price_per_m2: Math.round((ad.priceEur / ad.areaM2) * 10) / 10 } : {}),
    ...(ad.priceDropped !== undefined ? { price_dropped: ad.priceDropped } : {}),
    ...(ad.published ? { published: ad.published, days_listed: Math.max(0, Math.floor((today.getTime() - Date.parse(ad.published)) / DAY_MS)) } : {}),
    ...(ad.title ? { title: ad.title.slice(0, 200) } : {}),
    ...(ad.charges ? { rent_charges_eur_month: ad.charges } : {}),
    ...(ad.furnished !== undefined ? { furnished: ad.furnished } : {}),
  };
}

/** What stands at the address: the parcel, the building, its condominium, its energy diagnoses. Nothing without an address. */
async function atAddress(s: FrSources, notes: CoverageNotes, at: Located) {
  if (at.precision !== PlacePrecision.Address) {
    for (const section of [Section.Facts, Section.Building, Section.History]) notes.lack(section, "the home's own address is not known: pass it to read its building, energy diagnosis and past sales");
    return { diagnoses: [], parcel: undefined, building: undefined, condominium: undefined };
  }
  const id = at.found.id;
  const [parcel, building, diagnoses] = await Promise.all([
    notes.attempt(Section.Place, "land register", () => s.ask(Parts.parcel, "parcelAt", pointId(at.point), (p, call) => p.parcelAt!(at.point, call))),
    notes.attempt(Section.Building, "building register", () => s.ask(Parts.building, "building", id, (p, call) => p.building!(id, call))),
    notes.attempt(Section.Facts, "energy diagnoses", () => s.ask(Parts.diagnoses, "diagnoses", id, (p, call) => p.diagnoses!(id, call))),
  ]);
  const condominiumId = building?.condominiumId;
  const condominium = condominiumId ? await notes.attempt(Section.Building, "condominium register", () => s.ask(Parts.condominium, "condominium", condominiumId, (p, call) => p.condominium!(condominiumId, call))) : undefined;
  return { diagnoses: diagnoses ?? [], parcel: parcelOf(parcel, building), building, condominium };
}

function hazardsAndPlan(s: FrSources, notes: CoverageNotes, at: Located) {
  if (at.precision === PlacePrecision.Town) {
    for (const section of [Section.Risks, Section.Planning]) notes.lack(section, "only the town is known: pass the address");
    return Promise.resolve([undefined, undefined] as const);
  }
  const id = pointId(at.point);
  if (at.precision === PlacePrecision.Nearby) for (const section of [Section.Risks, Section.Planning]) notes.lack(section, "read at a point near the home, not at its address");
  return Promise.all([
    notes.attempt(Section.Risks, "risk report", () => s.ask(Parts.risks, "risks", id, (p, call) => p.risks!(at.point, call))),
    notes.attempt(Section.Planning, "planning documents", () => s.ask(Parts.planning, "planning", id, (p, call) => p.planning!(at.point, call))),
  ] as const);
}

export async function frPropertyOp(engine: Engine, input: FrPropertyQuery, scope: CallScope): Promise<{ result: FrPropertyResult; served: Served<unknown>; outputChars: number }> {
  const startedAt = Date.now();
  const today = new Date(startedAt);
  const day = today.toISOString().slice(0, 10);
  const s = new FrSources(engine, scope, input.max_age);
  const notes = new CoverageNotes();
  const ad = await readAd(engine, scope, s, input);
  const at = await locate(s, input, ad);
  const citycode = at.found.citycode;

  const hazards = hazardsAndPlan(s, notes, at);
  const series = pricesAround(s, notes, citycode);
  const cap = notes.attempt(Section.Rent, "rent control orders", () => capAround(s, citycode, at.point, at.precision !== PlacePrecision.Town, day));
  const { diagnoses, parcel, building, condominium } = await atAddress(s, notes, at);

  const type = homeType({ input, ad, diagnoses, building })?.value;
  const match = matchDiagnosis(currentHomes(diagnoses), { type, areaM2: input.area_m2 ?? ad?.areaM2, floor: input.floor ?? ad?.floor });
  if (!match.own && at.precision === PlacePrecision.Address && match.reason) notes.found(Section.Facts, match.reason);
  const facts = factsOf({ input, ad, own: match.own, diagnoses, building, parcel });
  const areaM2 = facts.living_area_m2?.value;
  const rooms = facts.rooms?.value;
  if (!type) for (const section of [Section.Value, Section.Rent]) notes.lack(section, "apartment or house is not known: pass property_type");
  else if (areaM2 === undefined) for (const section of [Section.Value, Section.Rent]) notes.lack(section, "the living area is not known: pass area_m2 for amounts, not only prices per m²");

  const segment = type && segmentOf(type, rooms);
  const [around, saleAds, rentAds, indicator, [risks, planning], priceSeries, capSources] = await Promise.all([
    salesAround(s, notes, at, type),
    type && adsAround(s, notes, at, Transaction.Sale, type, areaM2),
    type && adsAround(s, notes, at, Transaction.Rent, type, areaM2),
    segment && notes.attempt(Section.Rent, "official rent indicator", () => s.ask(Parts.rentIndicator, "rentIndicator", `${citycode}:${segment}`, (p, call) => p.rentIndicator!(citycode, segment, call))),
    hazards,
    series,
    cap,
  ]);

  const subject: Subject = { point: at.point, parcelId: parcel?.id, type: type ?? FrHomeType.Apartment, areaM2, rooms, landM2: facts.land_area_m2?.value };
  const [forSale, forRent] = await Promise.all([
    checkAds(engine, scope, subject, type ? (saleAds ?? []) : [], Transaction.Sale, FARTHEST_RING_M, ad?.id),
    checkAds(engine, scope, subject, type ? (rentAds ?? []) : [], Transaction.Rent, ADS_WITHIN_M, ad?.id),
  ]);
  if (forSale.failed) notes.found(Section.Value, AD_CHECK_FAILED);
  if (forRent.failed) notes.found(Section.Rent, AD_CHECK_FAILED);
  const askingPriceEur = input.asking_price_eur ?? (ad?.transaction === Transaction.Sale ? ad.priceEur : undefined);
  const value = type
    ? valueOf({ subject, sales: around.sales, index: pickIndex(priceSeries, type), ads: forSale.ads, adsLeftOut: forSale.leftOut, ownAdId: ad?.id, askingPriceEur, approximate: at.precision !== PlacePrecision.Address, today })
    : { comparables: [] };
  if (type && around.answered && !value.price_per_m2) notes.found(Section.Value, "too few recorded sales of similar homes nearby for an estimate");
  const rentCap = capSources && rentCapOf(capSources.town, capSources.zone, capSources.rows, { type, areaM2, rooms, year: facts.construction_year?.value });
  if (capSources && !capSources.zone) notes.lack(Section.Rent, "the rent control zone is not known at this precision");
  const rent = type ? rentOf({ subject, indicator, ads: forRent.ads, adsLeftOut: forRent.leftOut, cap: rentCap, valueEur: value.estimate?.value, ownAdId: ad?.id }) : { ...(rentCap ? { cap: rentCap } : {}) };
  const history = parcel ? pastSales(subject, around.sales) : [];
  const buildingRow = buildingOf(building, condominium, diagnoses);
  const risksRow = risks && risksOf(risks);
  const planningRow = planning && planningOf(planning);
  const rules = rulesFor({ department: placeRow(at, parcel).department, facts, building: buildingRow, cap: rentCap, planning: planningRow, risks: risksRow, today: day });

  const answered: readonly (readonly [Section, boolean])[] = [
    [Section.Place, true],
    [Section.Facts, Object.keys(facts).length > 0],
    [Section.Building, buildingRow !== undefined],
    [Section.Risks, risksRow !== undefined],
    [Section.Planning, planningRow !== undefined],
    [Section.History, history.length > 0],
    [Section.Value, value.price_per_m2 !== undefined],
    [Section.Rent, Object.keys(rent).length > 0],
    [Section.Rules, rules.length > 0],
    ...(ad ? [[Section.Listing, true] as const] : []),
  ];
  const coverage: Coverage[] = answered.map(([section, has]) => notes.of(section, has));
  const parts = Object.fromEntries(s.served);
  const provider = [...new Set(s.served.values())].join("+") || "none";
  const result = FrPropertyResultSchema.parse({
    place: placeRow(at, parcel),
    facts,
    building: buildingRow,
    risks: risksRow,
    planning: planningRow,
    history,
    value,
    rent,
    rules,
    listing: ad && listingOf(ad, today),
    coverage,
    meta: { cache: s.cacheStatus, latency_ms: Date.now() - startedAt, attempts: s.attempts },
  });
  return { result, served: { value: result, cache: s.cacheStatus, attempts: s.attempts, provider, parts }, outputChars: JSON.stringify(result).length };
}
