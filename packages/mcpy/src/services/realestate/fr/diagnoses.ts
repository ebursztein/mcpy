/** Which of an address's energy diagnoses is this home's. The wrong flat's class is worse than none. */

import type { FoundDiagnosis } from "../../../providers/realestate-fr-types.js";
import { FrHomeType, type DpeClass } from "../../../schemas-realestate-fr.js";

/** Two diagnoses this close in area are of one flat, once floor and door agree. */
const SAME_FLAT_M2 = 1.5;

const sameFlat = (a: FoundDiagnosis, b: FoundDiagnosis) =>
  a.floor === b.floor && a.door === b.door && a.areaM2 !== undefined && b.areaM2 !== undefined && Math.abs(a.areaM2 - b.areaM2) <= SAME_FLAT_M2;

/** The newest diagnosis of each home at the address. */
export function currentHomes(diagnoses: readonly FoundDiagnosis[]): FoundDiagnosis[] {
  const homes: FoundDiagnosis[] = [];
  for (const d of diagnoses.filter((x) => !x.wholeBuilding).sort((a, b) => b.date.localeCompare(a.date))) if (!homes.some((h) => sameFlat(h, d))) homes.push(d);
  return homes;
}

export interface DiagnosisMatch {
  own?: FoundDiagnosis;
  /** Why there is none. */
  reason?: string;
}

/** A house's diagnosis is the address's; a flat's is the only one with its area (and floor, when both are known). */
export function matchDiagnosis(homes: readonly FoundDiagnosis[], home: { type?: FrHomeType; areaM2?: number; floor?: number }): DiagnosisMatch {
  if (!homes.length) return { reason: "no energy diagnosis (DPE) since July 2021 at this address" };
  if (home.type === FrHomeType.House && homes.length === 1) return { own: homes[0] };
  if (home.areaM2 === undefined) return { reason: `${homes.length} homes here have an energy diagnosis; pass area_m2 (and floor) to pick this one's` };
  const byArea = homes.filter((h) => h.areaM2 !== undefined && Math.abs(h.areaM2 - home.areaM2!) <= SAME_FLAT_M2);
  const matches = home.floor === undefined ? byArea : byArea.filter((h) => h.floor === undefined || h.floor === home.floor);
  if (matches.length === 1) return { own: matches[0] };
  return { reason: matches.length ? `${matches.length} homes of this area have an energy diagnosis here${home.floor === undefined ? "; pass floor to pick one" : ""}` : "no energy diagnosis on record for a home of this area here" };
}

export function classCounts(homes: readonly FoundDiagnosis[]): Partial<Record<DpeClass, number>> | undefined {
  const counts: Partial<Record<DpeClass, number>> = {};
  for (const h of homes) if (h.energyClass) counts[h.energyClass] = (counts[h.energyClass] ?? 0) + 1;
  return Object.keys(counts).length ? counts : undefined;
}

/** The year most diagnosticians state; none when they are evenly split (a middle year would be one nobody states). */
export function diagnosedYear(diagnoses: readonly FoundDiagnosis[]): number | undefined {
  const counts = new Map<number, number>();
  for (const { constructionYear: year } of diagnoses) if (year) counts.set(year, (counts.get(year) ?? 0) + 1);
  const [first, second] = [...counts].sort((a, b) => b[1] - a[1]);
  return first && first[1] !== second?.[1] ? first[0] : undefined;
}

/** Every diagnosis says the same type of home. */
export function diagnosedType(homes: readonly FoundDiagnosis[]): FrHomeType | undefined {
  const types = new Set(homes.flatMap((h) => (h.type ? [h.type] : [])));
  return types.size === 1 ? [...types][0] : undefined;
}
