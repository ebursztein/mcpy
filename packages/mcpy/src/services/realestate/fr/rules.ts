/**
 * The rules that bite this home. Law, so dated: `VERIFIED_ON` is when every
 * line was last read at its source. Re-read them before changing it; pending
 * bills are said to be pending, never applied.
 */

import { RiskLevel, RuleStatus } from "../../../schemas-realestate.js";
import { FrHomeType, FrRule, HeatingEnergy, PlanningKind, type DpeClass, type FrBuilding, type FrFacts, type FrPlanning, type FrRentCap, type FrRisks, type FrRuleEntry } from "../../../schemas-realestate-fr.js";

export const VERIFIED_ON = "2026-11-29";

const SOURCE = {
  decency: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2042",
  freeze: "https://www.ecologie.gouv.fr/politiques-publiques/location-gel-loyers-passoires-energetiques",
  dpe: "https://www.service-public.gouv.fr/particuliers/vosdroits/F16096",
  audit: "https://www.service-public.gouv.fr/particuliers/vosdroits/F37110",
  diagnoses: "https://www.service-public.gouv.fr/particuliers/vosdroits/F10798",
  rentCap: "https://www.anil.org/documentation-experte/analyses-juridiques-jurisprudence/analyses-juridiques-accueil/analyses-juridiques-2026/loi-pour-retrouver-la-confiance-et-lequilibre-dans-les-rapports-locatifs/",
  planning: "https://www.geoportail-urbanisme.gouv.fr/",
} as const;

/** From when a home of this class may not be newly let, nor its lease renewed. */
const RENTAL_BAN: Readonly<Record<"mainland" | "overseas", Partial<Record<DpeClass, string>>>> = {
  mainland: { G: "2025-01-01", F: "2028-01-01", E: "2034-01-01" },
  overseas: { G: "2028-01-01", F: "2031-01-01" },
};
const PENDING_REPEAL = "A bill voted by the Assemblée nationale on 2026-11-24 would repeal this ban; it is not law (joint committee pending).";
/** Each cut of the factor that turns electricity into primary energy, and improves electric homes' classes. */
const ELECTRICITY_FACTOR = [
  { from: "2026-01-01", detail: "The electricity factor fell from 2.3 to 1.9 on 2026-01-01: an earlier diagnosis of an electrically heated home may be reissued free, with a better class." },
  { from: "2027-01-01", detail: "The electricity factor falls from 1.9 to 1.7 on 2027-01-01: an electrically heated home's class may improve." },
] as const;
const RENT_CONTROL_UNTIL = "2028-11-24";
const OLD_LEAD = 1949;
const ASBESTOS = 1997;

export interface RuleFacts {
  department: string;
  facts: FrFacts;
  building?: FrBuilding;
  cap?: FrRentCap;
  planning?: FrPlanning;
  risks?: FrRisks;
  today: string;
}

type Draft = Omit<FrRuleEntry, "verified_on">;

function energyRules({ facts, department, today }: RuleFacts): Draft[] {
  const out: Draft[] = [];
  const cls = facts.energy_class?.value;
  const overseas = department.startsWith("97");
  const ban = cls && RENTAL_BAN[overseas ? "overseas" : "mainland"][cls];
  if (ban) {
    const began = ban <= today;
    out.push({ rule: FrRule.EnergyRentalBan, status: began ? RuleStatus.Applies : RuleStatus.Upcoming, from: ban, detail: `Class ${cls}: ${began ? "cannot" : "from that day, cannot"} be newly let, nor its lease renewed. ${PENDING_REPEAL}`, source_url: SOURCE.decency });
  }
  if (cls === "F" || cls === "G") {
    out.push({ rule: FrRule.EnergyRentFreeze, status: RuleStatus.Applies, ...(overseas ? {} : { from: "2022-08-24" }), detail: `Class ${cls}: the rent may not be raised between tenants, nor indexed, until works bring it to class E.`, source_url: SOURCE.freeze });
  }
  if (facts.property_type?.value === FrHomeType.House && (cls === "E" || cls === "F" || cls === "G")) {
    out.push({ rule: FrRule.EnergyAudit, status: RuleStatus.Applies, detail: `A house of class ${cls} is sold with an energy audit, given before the promise of sale.`, source_url: SOURCE.audit });
  }
  const date = facts.energy_diagnosis_date?.value;
  if (cls && cls !== "A" && date && facts.heating_energy?.value === HeatingEnergy.Electricity) {
    for (const cut of ELECTRICITY_FACTOR) if (date < cut.from) out.push({ rule: FrRule.EnergyClassMayImprove, status: cut.from <= today ? RuleStatus.Applies : RuleStatus.Upcoming, from: cut.from, detail: cut.detail, source_url: SOURCE.dpe });
  }
  const until = facts.energy_diagnosis_valid_until?.value;
  if (until && until < today) out.push({ rule: FrRule.EnergyDiagnosisExpired, status: RuleStatus.Applies, from: until, detail: "The diagnosis on record has expired: a new one is needed to sell or let.", source_url: SOURCE.dpe });
  return out;
}

function rentRule({ cap }: RuleFacts): Draft[] {
  if (!cap) return [];
  const detail = cap.in_force
    ? "Rents are controlled: the base rent of a new or renewed lease may not exceed the order's maximum (a justified complement aside)."
    : "Rents are controlled here by law, but no order covering today was found: check the prefecture before setting a rent.";
  return [{ rule: FrRule.RentCap, status: cap.in_force ? RuleStatus.Applies : RuleStatus.MayApply, until: RENT_CONTROL_UNTIL, detail: `${cap.territory}: ${detail} Extended to ${RENT_CONTROL_UNTIL} by law 2026-1072 of 2026-11-21.`, source_url: SOURCE.rentCap }];
}

function ageRules({ facts }: RuleFacts): Draft[] {
  const year = facts.construction_year?.value;
  if (year === undefined) return [];
  const out: Draft[] = [];
  if (year < OLD_LEAD) out.push({ rule: FrRule.LeadDiagnosis, status: RuleStatus.Applies, detail: "Built before 1949: sold or let with a lead exposure report (CREP).", source_url: SOURCE.diagnoses });
  // The test is the building permit's date: a home finished that year or just after may predate it.
  if (year <= ASBESTOS + 1) out.push({ rule: FrRule.AsbestosDiagnosis, status: year < ASBESTOS ? RuleStatus.Applies : RuleStatus.MayApply, detail: "Permit before 1997-07-01: sold with an asbestos report.", source_url: SOURCE.diagnoses });
  return out;
}

function placeRules({ building, planning, risks }: RuleFacts): Draft[] {
  const out: Draft[] = [];
  const heritage: ReadonlySet<PlanningKind> = new Set([PlanningKind.HistoricMonument, PlanningKind.ProtectedSite, PlanningKind.RemarkableHeritage]);
  if (planning?.constraints.some((c) => heritage.has(c.kind)) || building?.historic_perimeter) {
    out.push({ rule: FrRule.HistoricPerimeter, status: RuleStatus.Applies, detail: "In a heritage perimeter: façade, window and roof works need the Architecte des Bâtiments de France's opinion.", source_url: SOURCE.planning });
  }
  if (risks?.exposed.some((r) => r.level !== RiskLevel.None && r.level !== RiskLevel.Unknown)) {
    out.push({ rule: FrRule.RiskDisclosure, status: RuleStatus.MayApply, detail: "Exposed to mapped risks: an état des risques is given with the ad, the sale and the lease.", source_url: SOURCE.diagnoses });
  }
  const c = building?.condominium;
  if (c?.manager_mandate_active === false) {
    out.push({ rule: FrRule.CondominiumManager, status: RuleStatus.Applies, ...(c.manager_mandate_ends ? { from: c.manager_mandate_ends } : {}), detail: "The condominium has no active manager (syndic) mandate on the national register: check who runs it before buying.", source_url: SOURCE.diagnoses });
  }
  return out;
}

export function rulesFor(about: RuleFacts): FrRuleEntry[] {
  return [...energyRules(about), ...rentRule(about), ...ageRules(about), ...placeRules(about)].map((r) => ({ ...r, verified_on: VERIFIED_ON }));
}
