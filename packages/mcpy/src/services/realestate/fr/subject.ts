/** The home's facts, one value each: who states it, in order of trust, and who disagrees. */

import type { FoundAd, FoundBuilding, FoundCondominium, FoundDiagnosis, FoundParcel } from "../../../providers/realestate-fr-types.js";
import { FactSource, type Fact } from "../../../schemas-realestate.js";
import { FrHomeType, type FrBuilding, type FrFacts, type FrPropertyQuery } from "../../../schemas-realestate-fr.js";
import { settle, within, withinShare, type Claim } from "../facts.js";
import { classCounts, currentHomes, diagnosedType, diagnosedYear } from "./diagnoses.js";

/** Carrez, living and advertised areas of one home differ by a metre or two. */
const AREA_TOLERANCE_M2 = 1.5;
/** Registers round a building's year to the decade it looks like. */
const YEAR_TOLERANCE = 10;
const COST_SHARE = 0.15;

export interface SubjectSources {
  input: FrPropertyQuery;
  ad?: FoundAd;
  /** The home's own diagnosis. */
  own?: FoundDiagnosis;
  /** Every diagnosis at the address. */
  diagnoses: readonly FoundDiagnosis[];
  building?: FoundBuilding | null;
  parcel?: FoundParcel;
}

/** What the caller and the ad say the home is; enough to pick its diagnosis and its comparables. */
export function homeType(s: Pick<SubjectSources, "input" | "ad" | "diagnoses" | "building">): Fact<FrHomeType> | undefined {
  return settle<FrHomeType>([
    { source: FactSource.Caller, value: s.input.property_type },
    { source: FactSource.Listing, value: s.ad?.type },
    { source: FactSource.EnergyDiagnosis, value: diagnosedType(currentHomes(s.diagnoses)) },
    { source: FactSource.BuildingRegister, value: s.building?.type },
  ]);
}

export function factsOf(s: SubjectSources): FrFacts {
  const { input, ad, own, building } = s;
  const type = homeType(s);
  const listing = <V>(value: V | undefined): Claim<V> => ({ source: FactSource.Listing, value });
  const caller = <V>(value: V | undefined): Claim<V> => ({ source: FactSource.Caller, value });
  const diagnosis = <V>(value: V | undefined): Claim<V> => ({ source: FactSource.EnergyDiagnosis, value });
  const register = <V>(value: V | undefined): Claim<V> => ({ source: FactSource.BuildingRegister, value });
  const facts = {
    property_type: type,
    living_area_m2: settle([caller(input.area_m2), diagnosis(own?.areaM2), listing(ad?.areaM2)], within(AREA_TOLERANCE_M2)),
    land_area_m2: settle([listing(ad?.landM2), { source: FactSource.Cadastre, value: type?.value === FrHomeType.House ? s.parcel?.areaM2 : undefined }], withinShare(0.1)),
    rooms: settle([caller(input.rooms), listing(ad?.rooms)]),
    bedrooms: settle([listing(ad?.bedrooms)]),
    floor: settle([caller(input.floor), listing(ad?.floor), diagnosis(own?.floor)]),
    construction_year: settle([register(building?.constructionYear), diagnosis(diagnosedYear(s.diagnoses)), listing(ad?.constructionYear)], within(YEAR_TOLERANCE)),
    energy_class: settle([diagnosis(own?.energyClass), listing(ad?.energyClass)]),
    emissions_class: settle([diagnosis(own?.emissionsClass), listing(ad?.emissionsClass)]),
    primary_energy_kwh_m2: settle([diagnosis(own?.primaryEnergyKwhM2), listing(ad?.primaryEnergyKwhM2)], withinShare(COST_SHARE)),
    energy_cost_eur_year: settle([diagnosis(own?.costEurYear && Math.round(own.costEurYear))]),
    energy_diagnosis_date: settle([diagnosis(own?.date)]),
    energy_diagnosis_valid_until: settle([diagnosis(own?.validUntil)]),
    // The building register speaks for the building: only where the home's own diagnosis is silent.
    heating_energy: settle([diagnosis(own?.heatingEnergy), ...(own?.heatingEnergy ? [] : [register(building?.heatingEnergy)])]),
    heating_system: settle([diagnosis(own?.heatingSystem), ...(own?.heatingSystem ? [] : [register(building?.heatingSystem)])]),
    condominium_fees_eur_year: settle([listing(ad?.feesEurYear)]),
    elevator: settle([listing(ad?.elevator)]),
    balcony: settle([listing(ad?.balcony)]),
    cellar: settle([listing(ad?.cellar)]),
    parking: settle([listing(ad?.parking)]),
  };
  return Object.fromEntries(Object.entries(facts).filter(([, v]) => v !== undefined)) as FrFacts;
}

const compact = <T extends object>(value: T): T | undefined => {
  const kept = Object.entries(value).filter(([, v]) => v !== undefined);
  return kept.length ? (Object.fromEntries(kept) as T) : undefined;
};

export function buildingOf(building: FoundBuilding | null | undefined, condominium: FoundCondominium | null | undefined, diagnoses: readonly FoundDiagnosis[]): FrBuilding | undefined {
  return compact<FrBuilding>({
    levels: building?.levels,
    dwellings: building?.dwellings,
    wall_insulated: building?.wallInsulated,
    energy_classes: classCounts(currentHomes(diagnoses)),
    historic_perimeter: building?.historicPerimeter,
    condominium:
      condominium
        ? compact({ lots: condominium.lots, dwelling_lots: condominium.dwellingLots, manager: condominium.manager, manager_mandate_active: condominium.mandateActive, manager_mandate_ends: condominium.mandateEnds, updated: condominium.updated })
        : undefined,
  });
}
