/**
 * Sales of homes like this one. Like for like first (same type, close in area
 * and rooms), the nearest ring that holds enough of them, each brought to the
 * latest month with the local index and weighed by how close, recent and alike
 * it is.
 */

import { distanceMeters } from "../../../providers/geo.js";
import type { FoundSale, Point } from "../../../providers/realestate-fr-types.js";
import { FrHomeType, SaleMatch, type FrComparable, type FrPastSale } from "../../../schemas-realestate-fr.js";
import { median } from "../stats.js";
import type { PriceIndex } from "./price-index.js";

/** The home being valued, as far as it is known. */
export interface Subject {
  point: Point;
  parcelId?: string;
  type: FrHomeType;
  areaM2?: number;
  rooms?: number;
  landM2?: number;
}

const DAY_MS = 86_400_000;
const MAX_AGE_DAYS = 4 * 365;
const MIN_AREA_M2 = 9;
/** Share of the subject's area a comparable may differ by. */
const AREA_BAND = { [FrHomeType.Apartment]: 0.25, [FrHomeType.House]: 0.3 } as const;
/** Rings searched in turn: the first holding enough sales is the neighbourhood. */
const RINGS_M = [300, 600, 1_000, 2_000];
/** The widest ground sales, and so sale ads, are taken from. */
export const FARTHEST_RING_M = RINGS_M.at(-1)!;
const ENOUGH = 12;
const MAX_USED = 40;
/** €/m² no home sells at between unrelated parties, anywhere in France. */
const PER_M2_BAND: readonly [number, number] = [200, 40_000];
/** And how far from the neighbourhood's own median a sale may stand. */
const MEDIAN_BAND: readonly [number, number] = [0.4, 2.5];
const HALF_WEIGHT_M = 250;
const SAME_AREA_M2 = 1.5;

export interface Weighed {
  sale: FoundSale;
  distanceM: number;
  perM2: number;
  adjustedPerM2: number;
  weight: number;
}

/** One home of the type asked about, sold alone, with a usable area and price. */
export function singleHomeSale(s: FoundSale, type: FrHomeType): s is FoundSale & { priceEur: number; areaM2: number } {
  if (!s.armsLength || !s.priceEur || !s.areaM2 || s.areaM2 < MIN_AREA_M2 || s.commercial) return false;
  return type === FrHomeType.House ? s.houses === 1 && s.apartments === 0 : s.apartments === 1 && s.houses === 0;
}

function alike(subject: Subject, s: FoundSale & { areaM2: number }): boolean {
  if (subject.areaM2 !== undefined && Math.abs(s.areaM2 / subject.areaM2 - 1) > AREA_BAND[subject.type]) return false;
  return subject.rooms === undefined || s.rooms === undefined || Math.abs(s.rooms - subject.rooms) <= 1;
}

function weightOf(subject: Subject, s: FoundSale & { areaM2: number }, distanceM: number, ageDays: number): number {
  const near = 1 / (1 + distanceM / HALF_WEIGHT_M);
  const recent = 1 - ageDays / (1.5 * MAX_AGE_DAYS);
  const size = subject.areaM2 === undefined ? 1 : 1 - Math.abs(s.areaM2 / subject.areaM2 - 1);
  const rooms = subject.rooms === undefined || s.rooms === undefined || s.rooms === subject.rooms ? 1 : 0.7;
  const land = subject.landM2 && s.landM2 ? 1 / (1 + Math.abs(Math.log(s.landM2 / subject.landM2))) : 1;
  return near * recent * size * rooms * land;
}

/** Comparables, heaviest first, and the ring they come from. None when nothing alike sold within reach. */
export function comparables(subject: Subject, sales: readonly FoundSale[], index: PriceIndex | undefined, today: Date): { used: Weighed[]; ringM: number } {
  const all = sales.flatMap((sale): Weighed[] => {
    if (!singleHomeSale(sale, subject.type) || sale.lat === undefined || sale.lon === undefined || !alike(subject, sale)) return [];
    const ageDays = (today.getTime() - Date.parse(sale.date)) / DAY_MS;
    const perM2 = sale.priceEur / sale.areaM2;
    if (ageDays > MAX_AGE_DAYS || perM2 < PER_M2_BAND[0] || perM2 > PER_M2_BAND[1]) return [];
    const distanceM = distanceMeters(subject.point, { lat: sale.lat, lon: sale.lon });
    return [{ sale, distanceM, perM2, adjustedPerM2: perM2 * (index?.factor(sale.date) ?? 1), weight: weightOf(subject, sale, distanceM, Math.max(0, ageDays)) }];
  });
  const center = median(all.map((w) => w.adjustedPerM2));
  if (center === undefined) return { used: [], ringM: RINGS_M.at(-1)! };
  const sane = all.filter((w) => w.adjustedPerM2 >= center * MEDIAN_BAND[0] && w.adjustedPerM2 <= center * MEDIAN_BAND[1]);
  const ringM = RINGS_M.find((r) => sane.filter((w) => w.distanceM <= r).length >= ENOUGH) ?? RINGS_M.at(-1)!;
  const used = sane.filter((w) => w.distanceM <= ringM).sort((a, b) => b.weight - a.weight);
  return { used: used.slice(0, MAX_USED), ringM };
}

const saleRow = (s: FoundSale & { priceEur: number }) => ({
  date: s.date,
  price_eur: s.priceEur,
  ...(s.areaM2 ? { area_m2: s.areaM2, area_basis: s.areaBasis, price_per_m2: Math.round(s.priceEur / s.areaM2) } : {}),
  ...(s.rooms ? { rooms: s.rooms } : {}),
  ...(s.landM2 ? { land_m2: s.landM2 } : {}),
  address: s.address,
});

export const comparableRow = (w: Weighed): FrComparable => ({ ...saleRow(w.sale as FoundSale & { priceEur: number }), distance_m: Math.round(w.distanceM), adjusted_price_per_m2: Math.round(w.adjustedPerM2) });

/** Sales on the home's own parcel, newest first; a house's are its own, a flat's only when the area says so. */
export function pastSales(subject: Pick<Subject, "parcelId" | "areaM2" | "type">, sales: readonly FoundSale[]): FrPastSale[] {
  return sales
    .filter((s): s is FoundSale & { priceEur: number } => s.parcelId === subject.parcelId && s.armsLength && !!s.priceEur && s.apartments + s.houses === 1 && s.commercial === 0)
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((s) => {
      const sameArea = subject.areaM2 !== undefined && s.areaM2 !== undefined && Math.abs(s.areaM2 - subject.areaM2) <= SAME_AREA_M2;
      const match = subject.type === FrHomeType.House && s.houses === 1 ? SaleMatch.ThisHome : sameArea ? SaleMatch.LikelyThisHome : SaleMatch.SameParcel;
      return { ...saleRow(s), match };
    });
}
