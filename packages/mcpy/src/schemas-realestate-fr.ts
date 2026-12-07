/**
 * Public contract for realestate_fr_property: everything about one home in
 * France. Prices are in euros, areas in square metres. No provider appears
 * anywhere; a figure says its basis and a fact who states it.
 */

import { z } from "zod";
import { strictInput } from "./api/input.js";
import { enumOf } from "./enums.js";
import { ResultMetaSchema } from "./schemas.js";
import { CoverageSchema, DaySchema, EstimateSchema, factOf, HazardSchema, RiskLevelSchema, RuleStatusSchema } from "./schemas-realestate.js";

export const DEFAULT_PROPERTY_MAX_AGE_SECONDS = 86_400;

const homeType = enumOf({ Apartment: "apartment", House: "house" } as const);
export const FrHomeType = homeType.values;
export const FrHomeTypeSchema = homeType.schema;
export type FrHomeType = z.infer<typeof FrHomeTypeSchema>;

/** DPE (energy) and GES (emissions) classes. */
export const DpeClassSchema = z.enum(["A", "B", "C", "D", "E", "F", "G"]);
export type DpeClass = z.infer<typeof DpeClassSchema>;

const placePrecision = enumOf({
  /** The home's own address. */
  Address: "address",
  /** A point on the street, or a disk of a few hundred metres (an ad's blurred position). */
  Nearby: "nearby",
  /** Only the town is known. */
  Town: "town",
} as const);
export const PlacePrecision = placePrecision.values;
export const PlacePrecisionSchema = placePrecision.schema;
export type PlacePrecision = z.infer<typeof PlacePrecisionSchema>;

const heatingEnergy = enumOf({ Electricity: "electricity", Gas: "gas", Oil: "oil", Wood: "wood", DistrictHeating: "district_heating", Lpg: "lpg", Coal: "coal", Other: "other" } as const);
export const HeatingEnergy = heatingEnergy.values;
export const HeatingEnergySchema = heatingEnergy.schema;
export type HeatingEnergy = z.infer<typeof HeatingEnergySchema>;

const heatingSystem = enumOf({ Individual: "individual", Collective: "collective", Mixed: "mixed" } as const);
export const HeatingSystem = heatingSystem.values;
export const HeatingSystemSchema = heatingSystem.schema;
export type HeatingSystem = z.infer<typeof HeatingSystemSchema>;

const planningKind = enumOf({ HistoricMonument: "historic_monument", ProtectedSite: "protected_site", RemarkableHeritage: "remarkable_heritage", NaturalRiskPlan: "natural_risk_plan", TechnologicalRiskPlan: "technological_risk_plan", StreetAlignment: "street_alignment" } as const);
export const PlanningKind = planningKind.values;
export const PlanningKindSchema = planningKind.schema;
export type PlanningKind = z.infer<typeof PlanningKindSchema>;

const zoneKind = enumOf({ Urban: "urban", ToUrbanize: "to_urbanize", Agricultural: "agricultural", Natural: "natural", Other: "other" } as const);
export const ZoneKind = zoneKind.values;
export const ZoneKindSchema = zoneKind.schema;
export type ZoneKind = z.infer<typeof ZoneKindSchema>;

const frRule = enumOf({
  EnergyRentalBan: "energy_rental_ban",
  EnergyRentFreeze: "energy_rent_freeze",
  EnergyAudit: "energy_audit",
  EnergyClassMayImprove: "energy_class_may_improve",
  EnergyDiagnosisExpired: "energy_diagnosis_expired",
  RentCap: "rent_cap",
  HistoricPerimeter: "historic_perimeter",
  LeadDiagnosis: "lead_diagnosis",
  AsbestosDiagnosis: "asbestos_diagnosis",
  RiskDisclosure: "risk_disclosure",
  CondominiumManager: "condominium_manager",
} as const);
export const FrRule = frRule.values;
export const FrRuleSchema = frRule.schema;
export type FrRule = z.infer<typeof FrRuleSchema>;

const areaBasis = enumOf({ Carrez: "carrez", Built: "built" } as const);
export const AreaBasis = areaBasis.values;
export const AreaBasisSchema = areaBasis.schema;
export type AreaBasis = z.infer<typeof AreaBasisSchema>;

/** How a past sale relates to the home asked about. */
const saleMatch = enumOf({ ThisHome: "this_home", LikelyThisHome: "likely_this_home", SameParcel: "same_parcel" } as const);
export const SaleMatch = saleMatch.values;
export const SaleMatchSchema = saleMatch.schema;
export type SaleMatch = z.infer<typeof SaleMatchSchema>;

const transaction = enumOf({ Sale: "sale", Rent: "rent" } as const);
export const Transaction = transaction.values;
export const TransactionSchema = transaction.schema;
export type Transaction = z.infer<typeof TransactionSchema>;

export const FrPropertyInputSchema = strictInput({
    address: z.string().trim().min(5).max(300).optional().describe("Postal address in France, with the number, street and town"),
    url: z.url({ protocol: /^https?$/ }).max(2_000).optional().describe("A listing on bienici.com, pap.fr or seloger.com. Add address when you know it: ads hide it"),
    lat: z.number().min(-22).max(52).optional().describe("With lon: a point, when there is no address"),
    lon: z.number().min(-64).max(56).optional(),
    property_type: FrHomeTypeSchema.optional(),
    area_m2: z.number().min(8).max(2_000).optional().describe("Living area: sharpens the value and the rent, and picks the flat's own energy diagnosis"),
    rooms: z.number().int().min(1).max(30).optional().describe("Main rooms (pièces), kitchen and bathroom not counted"),
    floor: z.number().int().min(-2).max(60).optional().describe("0 is the ground floor (rez-de-chaussée)"),
    asking_price_eur: z.number().positive().max(1e9).optional().describe("Compared with the estimate"),
    max_age: z.number().int().min(0).max(2_592_000).default(DEFAULT_PROPERTY_MAX_AGE_SECONDS).describe("Oldest cached answer to accept, in seconds (default a day; listings never older than an hour)"),
})
  .refine((i) => (i.lat === undefined) === (i.lon === undefined), { message: "lat and lon go together", path: ["lon"] })
  .refine((i) => i.address !== undefined || i.url !== undefined || i.lat !== undefined, { message: "pass an address, a listing url, or lat and lon", path: ["address"] })
  .refine((i) => i.address === undefined || i.lat === undefined, { message: "pass an address or a point, not both", path: ["lat"] });

export const FrPlaceSchema = z.object({
  label: z.string(),
  precision: PlacePrecisionSchema,
  precision_m: z.number().optional().describe("Radius of the disk the home is in"),
  lat: z.number(),
  lon: z.number(),
  postcode: z.string(),
  city: z.string(),
  citycode: z.string().describe("INSEE commune code"),
  department: z.string(),
  parcel_id: z.string().optional(),
  parcel_area_m2: z.number().optional(),
  alternatives: z.array(z.string()).optional().describe("Other addresses the text could mean"),
});
export type FrPlace = z.infer<typeof FrPlaceSchema>;

const num = factOf(z.number()).optional();
const bool = factOf(z.boolean()).optional();
export const FrFactsSchema = z.object({
  property_type: factOf(FrHomeTypeSchema).optional(),
  living_area_m2: num,
  land_area_m2: num,
  rooms: num,
  bedrooms: num,
  floor: num,
  construction_year: num,
  energy_class: factOf(DpeClassSchema).optional().describe("This home's own DPE, never its building's"),
  emissions_class: factOf(DpeClassSchema).optional(),
  primary_energy_kwh_m2: num,
  energy_cost_eur_year: num,
  energy_diagnosis_date: factOf(DaySchema).optional(),
  energy_diagnosis_valid_until: factOf(DaySchema).optional(),
  heating_energy: factOf(HeatingEnergySchema).optional(),
  heating_system: factOf(HeatingSystemSchema).optional(),
  condominium_fees_eur_year: num,
  elevator: bool,
  balcony: bool,
  cellar: bool,
  parking: bool,
});
export type FrFacts = z.infer<typeof FrFactsSchema>;

export const FrBuildingSchema = z.object({
  levels: z.number().optional(),
  dwellings: z.number().optional(),
  wall_insulated: z.boolean().optional(),
  energy_classes: z.partialRecord(DpeClassSchema, z.number()).optional().describe("How many flats diagnosed at this address have each class"),
  historic_perimeter: z.boolean().optional(),
  condominium: z
    .object({ lots: z.number().optional(), dwelling_lots: z.number().optional(), manager: z.string().optional(), manager_mandate_active: z.boolean().optional(), manager_mandate_ends: DaySchema.optional(), updated: DaySchema.optional() })
    .optional(),
});
export type FrBuilding = z.infer<typeof FrBuildingSchema>;

export const FrRiskSchema = z.object({
  hazard: HazardSchema,
  level: RiskLevelSchema.describe("At this address"),
  town_level: RiskLevelSchema.optional(),
  detail: z.string().optional(),
});
export const FrRisksSchema = z.object({ exposed: z.array(FrRiskSchema), clear: z.array(HazardSchema).describe("Assessed and not concerned, here or in the town") });
export type FrRisks = z.infer<typeof FrRisksSchema>;

export const FrPlanningSchema = z.object({
  zones: z.array(z.object({ code: z.string(), label: z.string().optional(), kind: ZoneKindSchema })),
  constraints: z.array(z.object({ kind: PlanningKindSchema, names: z.array(z.string()), count: z.number().int() })),
});
export type FrPlanning = z.infer<typeof FrPlanningSchema>;

export const FrSaleSchema = z.object({
  date: DaySchema,
  price_eur: z.number(),
  area_m2: z.number().optional(),
  area_basis: AreaBasisSchema.optional(),
  price_per_m2: z.number().optional(),
  rooms: z.number().optional(),
  land_m2: z.number().optional(),
  address: z.string(),
});
export const FrPastSaleSchema = FrSaleSchema.extend({ match: SaleMatchSchema });
export type FrPastSale = z.infer<typeof FrPastSaleSchema>;
export const FrComparableSchema = FrSaleSchema.extend({ distance_m: z.number(), adjusted_price_per_m2: z.number().describe("Brought to the estimate's month with the local index") });
export type FrComparable = z.infer<typeof FrComparableSchema>;

export const FrValueSchema = z.object({
  estimate: EstimateSchema.optional().describe("What this home would sell for, in euros"),
  price_per_m2: EstimateSchema.optional(),
  comparables: z.array(FrComparableSchema),
  asking_price_per_m2: EstimateSchema.optional().describe("What similar homes are advertised at now"),
  asking_over_sold_pct: z.number().optional().describe("How far current asking prices stand above recorded ones"),
  subject_asking_vs_estimate_pct: z.number().optional().describe("This home's asking price against the estimate"),
  market: z
    .object({ area: z.string(), price_per_m2: z.number(), sales: z.number().int(), as_of: z.string(), change_1y_pct: z.number().optional(), change_3y_pct: z.number().optional() })
    .optional()
    .describe("Recorded sales of this type in the town, or the département when the town has too few"),
});
export type FrValue = z.infer<typeof FrValueSchema>;

export const FrRentCapSchema = z.object({
  territory: z.string(),
  in_force: z.boolean().describe("False: the territory is rent-controlled but no order covering today was found"),
  zone: z.string().optional(),
  valid_from: DaySchema.optional(),
  valid_until: DaySchema.optional(),
  unfurnished_per_m2: z.object({ low: z.number(), high: z.number() }).optional().describe("Highest rent per m² per month, charges excluded; a range when the year or room count is unknown"),
  furnished_per_m2: z.object({ low: z.number(), high: z.number() }).optional(),
  unfurnished_eur_month: z.number().optional(),
  furnished_eur_month: z.number().optional(),
  source_url: z.string().optional(),
});
export type FrRentCap = z.infer<typeof FrRentCapSchema>;

export const FrRentSchema = z.object({
  unfurnished: EstimateSchema.optional().describe("Market rent per month, charges included"),
  unfurnished_per_m2: EstimateSchema.optional(),
  furnished: EstimateSchema.optional(),
  furnished_per_m2: EstimateSchema.optional(),
  cap: FrRentCapSchema.optional(),
  cap_binds: z.boolean().optional().describe("The unfurnished market rent, charges excluded, is above the legal cap"),
  gross_yield_pct: z.number().optional().describe("A year of unfurnished rent (charges excluded when known, never above the cap) over the estimated value"),
});
export type FrRent = z.infer<typeof FrRentSchema>;

export const FrRuleEntrySchema = z.object({ rule: FrRuleSchema, status: RuleStatusSchema, from: DaySchema.optional(), until: DaySchema.optional(), detail: z.string(), source_url: z.string(), verified_on: DaySchema });
export type FrRuleEntry = z.infer<typeof FrRuleEntrySchema>;

export const FrListingSchema = z.object({
  url: z.string(),
  transaction: TransactionSchema,
  price_eur: z.number().optional(),
  price_per_m2: z.number().optional(),
  price_dropped: z.boolean().optional(),
  published: DaySchema.optional(),
  days_listed: z.number().int().optional(),
  title: z.string().optional(),
  rent_charges_eur_month: z.number().optional(),
  furnished: z.boolean().optional(),
});
export type FrListing = z.infer<typeof FrListingSchema>;

export const FrPropertyResultSchema = z.object({
  place: FrPlaceSchema,
  facts: FrFactsSchema,
  building: FrBuildingSchema.optional(),
  risks: FrRisksSchema.optional(),
  planning: FrPlanningSchema.optional(),
  history: z.array(FrPastSaleSchema),
  value: FrValueSchema,
  rent: FrRentSchema,
  rules: z.array(FrRuleEntrySchema),
  listing: FrListingSchema.optional(),
  coverage: z.array(CoverageSchema).describe("How each section was answered: missing is missing, never zero"),
  meta: ResultMetaSchema,
});

export type FrPropertyInput = z.input<typeof FrPropertyInputSchema>;
export type FrPropertyQuery = z.infer<typeof FrPropertyInputSchema>;
export type FrPropertyResult = z.infer<typeof FrPropertyResultSchema>;

/** The `realestate` namespace of the SDK and the REST client. */
export interface RealEstateApi {
  /** realestate_fr_property: everything about one home in France. */
  frProperty(input: FrPropertyInput): Promise<FrPropertyResult>;
}
