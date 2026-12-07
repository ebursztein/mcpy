/**
 * What every real estate tool shares, whatever the country: how a figure was
 * established, how sure it is, how sources disagreed and what could not be
 * answered. Each country's tool fills these in its own units and currency.
 */

import { z } from "zod";
import { enumOf } from "./enums.js";

/** What kind of figure this is: a deed, an ad, an index, an official reference, or worked out from several. */
const valueBasis = enumOf({ RecordedSale: "recorded_sale", AskingPrice: "asking_price", Index: "index", OfficialReference: "official_reference", Estimate: "estimate" } as const);
export const ValueBasis = valueBasis.values;
export const ValueBasisSchema = valueBasis.schema;
export type ValueBasis = z.infer<typeof ValueBasisSchema>;

const confidence = enumOf({ High: "high", Medium: "medium", Low: "low" } as const);
export const Confidence = confidence.values;
export const ConfidenceSchema = confidence.schema;
export type Confidence = z.infer<typeof ConfidenceSchema>;

/** Who states a fact about a home. Never a vendor: the kind of record it comes from. */
const factSource = enumOf({
  Caller: "caller",
  Listing: "listing",
  Deed: "deed",
  EnergyDiagnosis: "energy_diagnosis",
  BuildingRegister: "building_register",
  CondominiumRegister: "condominium_register",
  Cadastre: "cadastre",
} as const);
export const FactSource = factSource.values;
export const FactSourceSchema = factSource.schema;
export type FactSource = z.infer<typeof FactSourceSchema>;

/** The parts of a property answer; `coverage` says how each was answered. */
const section = enumOf({ Place: "place", Facts: "facts", Building: "building", Risks: "risks", Planning: "planning", History: "history", Value: "value", Rent: "rent", Rules: "rules", Listing: "listing" } as const);
export const Section = section.values;
export const SectionSchema = section.schema;
export type Section = z.infer<typeof SectionSchema>;

const sectionStatus = enumOf({
  Ok: "ok",
  /** Answered, but some of its sources or inputs were missing. */
  Partial: "partial",
  /** Every source answered and none had anything. */
  Empty: "empty",
  /** The sources failed, or cover nothing here: this says nothing about the property. */
  Unavailable: "unavailable",
} as const);
export const SectionStatus = sectionStatus.values;
export const SectionStatusSchema = sectionStatus.schema;
export type SectionStatus = z.infer<typeof SectionStatusSchema>;

export const CoverageSchema = z.object({ section: SectionSchema, status: SectionStatusSchema, reasons: z.array(z.string()).optional().describe("What is missing and why, and what to pass to get it") });
export type Coverage = z.infer<typeof CoverageSchema>;

/** One fact: the value that won, who states it, and who disagrees beyond tolerance. */
export function factOf<V extends z.ZodType>(value: V) {
  return z.object({ value, source: FactSourceSchema, conflicts: z.array(z.object({ value, source: FactSourceSchema })).optional().describe("Other sources that disagree") });
}
export interface Fact<V> {
  value: V;
  source: FactSource;
  conflicts?: { value: V; source: FactSource }[];
}

/** One figure worked out from evidence, with the range it may lie in. */
export const EstimateSchema = z.object({
  value: z.number(),
  low: z.number().describe("The middle 60% of the evidence lies between low and high"),
  high: z.number(),
  confidence: ConfidenceSchema,
  basis: z.array(ValueBasisSchema),
  evidence: z.number().int().describe("How many sales, ads or references it rests on"),
  as_of: z.string().optional().describe("Month (YYYY-MM) the figure is stated at"),
  method: z.string(),
});
export type Estimate = z.infer<typeof EstimateSchema>;

const hazard = enumOf({
  Flood: "flood",
  Groundwater: "groundwater",
  CoastalFlood: "coastal_flood",
  CoastalErosion: "coastal_erosion",
  Earthquake: "earthquake",
  GroundMovement: "ground_movement",
  ClayShrink: "clay_shrink",
  Avalanche: "avalanche",
  Wildfire: "wildfire",
  Volcano: "volcano",
  Wind: "wind",
  Radon: "radon",
  Industrial: "industrial",
  Nuclear: "nuclear",
  HazardousPipeline: "hazardous_pipeline",
  SoilPollution: "soil_pollution",
  DamFailure: "dam_failure",
  Mining: "mining",
} as const);
export const Hazard = hazard.values;
export const HazardSchema = hazard.schema;
export type Hazard = z.infer<typeof HazardSchema>;

/** `present`: exposed, at a level the source does not state. `unknown`: not assessed there. */
const riskLevel = enumOf({ None: "none", Low: "low", Medium: "medium", High: "high", Present: "present", Unknown: "unknown" } as const);
export const RiskLevel = riskLevel.values;
export const RiskLevelSchema = riskLevel.schema;
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

const ruleStatus = enumOf({ Applies: "applies", Upcoming: "upcoming", MayApply: "may_apply" } as const);
export const RuleStatus = ruleStatus.values;
export const RuleStatusSchema = ruleStatus.schema;
export type RuleStatus = z.infer<typeof RuleStatusSchema>;

export const DaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
