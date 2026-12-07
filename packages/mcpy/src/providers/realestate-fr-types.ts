/**
 * Contract for French real estate sources. Each answers the parts it knows;
 * the service asks every part at once and merges them into one property.
 * A source reports what it states and leaves the rest undefined; a place it
 * knows nothing of is null or an empty list, never an error.
 */

import type { AreaBasis, DpeClass, FrHomeType, HeatingEnergy, HeatingSystem, PlanningKind, Transaction, ZoneKind } from "../schemas-realestate-fr.js";
import type { Hazard, RiskLevel } from "../schemas-realestate.js";
import type { ProviderCall } from "./types.js";

export interface Point {
  lat: number;
  lon: number;
}

export interface FoundPlace extends Point {
  /** BAN key, `<citycode>_<street>_<number>`: building and energy registers use it. */
  id: string;
  label: string;
  kind: "housenumber" | "street" | "locality" | "municipality";
  /** 0 to 1: how well it matches what was asked. */
  score: number;
  postcode: string;
  citycode: string;
  city: string;
}

export interface FoundParcel {
  id: string;
  areaM2?: number;
}

/** A cadastral section: the unit sales are published by. */
export interface FoundSection {
  citycode: string;
  /** Five characters: absorbed-commune prefix and section (`000AR`). */
  code: string;
  distanceM: number;
}

export interface FoundBuilding {
  type?: FrHomeType;
  constructionYear?: number;
  levels?: number;
  dwellings?: number;
  parcelIds: string[];
  wallInsulated?: boolean;
  heatingEnergy?: HeatingEnergy;
  heatingSystem?: HeatingSystem;
  condominiumId?: string;
  historicPerimeter?: boolean;
}

export interface FoundCondominium {
  lots?: number;
  dwellingLots?: number;
  manager?: string;
  mandateActive?: boolean;
  mandateEnds?: string;
  updated?: string;
}

/** One energy diagnosis (DPE) on record at an address. */
export interface FoundDiagnosis {
  id: string;
  date: string;
  validUntil?: string;
  energyClass?: DpeClass;
  emissionsClass?: DpeClass;
  primaryEnergyKwhM2?: number;
  areaM2?: number;
  floor?: number;
  door?: "left" | "right" | "middle";
  type?: FrHomeType;
  constructionYear?: number;
  heatingEnergy?: HeatingEnergy;
  heatingSystem?: HeatingSystem;
  costEurYear?: number;
  /** The whole building was diagnosed, not one home. */
  wholeBuilding: boolean;
}

/** One recorded transaction (a deed may cover several lots). */
export interface FoundSale {
  id: string;
  date: string;
  /** An ordinary sale, off-plan sale or auction; false for exchanges and expropriations. */
  armsLength: boolean;
  priceEur?: number;
  address: string;
  parcelId: string;
  lat?: number;
  lon?: number;
  apartments: number;
  houses: number;
  commercial: number;
  areaM2?: number;
  areaBasis?: AreaBasis;
  rooms?: number;
  landM2?: number;
}

/** A month of an area's recorded sales, per home type: count and median €/m². */
export interface FoundPriceMonth {
  month: string;
  apartment?: { sales: number; medianPerM2: number };
  house?: { sales: number; medianPerM2: number };
}
export interface FoundPriceSeries {
  area: string;
  months: FoundPriceMonth[];
}

export interface FoundRisk {
  hazard: Hazard;
  address: RiskLevel;
  town: RiskLevel;
  detail?: string;
}

export interface FoundPlanning {
  zones: { code: string; label?: string; kind: ZoneKind }[];
  constraints: { kind: PlanningKind; name?: string }[];
}

/** A town's official asking-rent indicator, €/m²/month with charges, unfurnished. */
export interface FoundRentIndicator {
  year: number;
  perM2: number;
  low: number;
  high: number;
  observations: number;
}
/** Which homes a rent indicator covers. */
export type RentSegment = "apartment" | "apartment_1_2" | "apartment_3_plus" | "house";

export interface FoundCapTown {
  territory: string;
  name: string;
  zones: string[];
}
/** A rent zone's outline: polygons as rings of [lon, lat]; the first ring is the outside. */
export interface FoundCapZone {
  zone: string;
  from: string;
  until: string;
  polygons: [number, number][][][];
}
export interface FoundCapRow {
  from: string;
  until: string;
  rooms: number;
  homeType?: FrHomeType;
  builtFrom?: number;
  builtUntil?: number;
  furnished: boolean;
  maxPerM2: number;
  sourceUrl?: string;
}

export interface FoundAd {
  id: string;
  url: string;
  transaction: Transaction;
  type?: FrHomeType;
  title?: string;
  /** The start of the ad's own text, plain. */
  description?: string;
  priceEur?: number;
  areaM2?: number;
  landM2?: number;
  rooms?: number;
  bedrooms?: number;
  floor?: number;
  elevator?: boolean;
  balcony?: boolean;
  cellar?: boolean;
  parking?: boolean;
  constructionYear?: number;
  energyClass?: DpeClass;
  emissionsClass?: DpeClass;
  primaryEnergyKwhM2?: number;
  feesEurYear?: number;
  postcode?: string;
  city?: string;
  lat?: number;
  lon?: number;
  /** Radius of the disk the position was blurred to. */
  precisionM?: number;
  published?: string;
  priceDropped?: boolean;
  /** Rentals: the advertised rent without charges, the charges, and whether it is furnished. */
  rentWithoutCharges?: number;
  charges?: number;
  furnished?: boolean;
}

export interface AdSearch {
  postcode: string;
  citycode: string;
  transaction: Transaction;
  type: FrHomeType;
  minAreaM2?: number;
  maxAreaM2?: number;
}

export interface RealEstateFrProvider {
  readonly id: string;
  readonly costPerCall: number;
  readonly circuitBreaker?: boolean;
  readonly attemptTimeoutMs?: number;
  search?(query: string, call: ProviderCall): Promise<FoundPlace[]>;
  /** The nearest address to a point. */
  reverse?(point: Point, call: ProviderCall): Promise<FoundPlace | null>;
  parcelAt?(point: Point, call: ProviderCall): Promise<FoundParcel | null>;
  /** Sections within `radiusM` of a point, nearest first. */
  sectionsNear?(point: Point, radiusM: number, call: ProviderCall): Promise<FoundSection[]>;
  building?(addressId: string, call: ProviderCall): Promise<FoundBuilding | null>;
  condominium?(id: string, call: ProviderCall): Promise<FoundCondominium | null>;
  diagnoses?(addressId: string, call: ProviderCall): Promise<FoundDiagnosis[]>;
  sales?(section: { citycode: string; code: string }, call: ProviderCall): Promise<FoundSale[]>;
  prices?(area: { level: "commune" | "departement"; code: string }, call: ProviderCall): Promise<FoundPriceSeries>;
  risks?(point: Point, call: ProviderCall): Promise<FoundRisk[]>;
  planning?(point: Point, call: ProviderCall): Promise<FoundPlanning>;
  rentIndicator?(citycode: string, segment: RentSegment, call: ProviderCall): Promise<FoundRentIndicator | null>;
  capTown?(citycode: string, call: ProviderCall): Promise<FoundCapTown | null>;
  capZones?(territory: string, call: ProviderCall): Promise<FoundCapZone[]>;
  capRows?(query: { territory: string; zone: string; day: string }, call: ProviderCall): Promise<FoundCapRow[]>;
  ads?(search: AdSearch, call: ProviderCall): Promise<FoundAd[]>;
  /** Null when it is no longer published. */
  ad?(id: string, call: ProviderCall): Promise<FoundAd | null>;
}

/** The parts a source may answer. */
export type RealEstateFrPart = Exclude<keyof RealEstateFrProvider, "id" | "costPerCall" | "circuitBreaker" | "attemptTimeoutMs">;
