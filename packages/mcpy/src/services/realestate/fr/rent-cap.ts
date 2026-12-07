/** The legal maximum rent, where rents are controlled: the zone the home is in and what its order allows. */

import { inPolygon } from "../../../providers/geo.js";
import type { FoundCapRow, FoundCapTown, FoundCapZone, Point } from "../../../providers/realestate-fr-types.js";
import type { FrHomeType, FrRentCap } from "../../../schemas-realestate-fr.js";

/** Orders count four rooms and more as one. */
const MAX_ROOMS = 4;

export const zoneAt = (point: Point, zones: readonly FoundCapZone[], day: string): string | undefined =>
  [...zones].sort((a, b) => b.until.localeCompare(a.until)).find((z) => z.from <= day && z.polygons.some((rings) => inPolygon(point, rings)))?.zone;

function range(rows: readonly FoundCapRow[]): { low: number; high: number } | undefined {
  if (!rows.length) return undefined;
  const max = rows.map((r) => r.maxPerM2);
  return { low: Math.min(...max), high: Math.max(...max) };
}

const inEra = (year: number, r: FoundCapRow) => (r.builtFrom === undefined || year >= r.builtFrom) && (r.builtUntil === undefined || year <= r.builtUntil);

export function rentCapOf(town: FoundCapTown, zone: string | undefined, rows: readonly FoundCapRow[], home: { type?: FrHomeType; areaM2?: number; rooms?: number; year?: number }): FrRentCap {
  const fits = rows.filter(
    (r) =>
      (home.rooms === undefined || r.rooms === Math.min(home.rooms, MAX_ROOMS)) &&
      (home.year === undefined || inEra(home.year, r)) &&
      (home.type === undefined || r.homeType === undefined || r.homeType === home.type),
  );
  const unfurnished = range(fits.filter((r) => !r.furnished));
  const furnished = range(fits.filter((r) => r.furnished));
  // One amount only when nothing about the home leaves a choice of rows.
  const monthly = (r: { low: number; high: number } | undefined) => (r && r.low === r.high && home.areaM2 !== undefined ? Math.round(r.low * home.areaM2) : undefined);
  const first = fits[0];
  return {
    territory: town.name,
    in_force: fits.length > 0,
    ...(zone !== undefined ? { zone } : {}),
    ...(first ? { valid_from: first.from, valid_until: first.until } : {}),
    ...(unfurnished ? { unfurnished_per_m2: unfurnished } : {}),
    ...(furnished ? { furnished_per_m2: furnished } : {}),
    ...(monthly(unfurnished) !== undefined ? { unfurnished_eur_month: monthly(unfurnished) } : {}),
    ...(monthly(furnished) !== undefined ? { furnished_eur_month: monthly(furnished) } : {}),
    ...(first?.sourceUrl ? { source_url: first.sourceUrl } : {}),
  };
}
