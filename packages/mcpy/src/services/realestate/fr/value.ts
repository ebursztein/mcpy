/** What the home would sell for: one estimate from comparable sales, set against its market and current ads. */

import { distanceMeters } from "../../../providers/geo.js";
import type { FoundAd, FoundSale } from "../../../providers/realestate-fr-types.js";
import { Confidence, ValueBasis, type Estimate } from "../../../schemas-realestate.js";
import { FrHomeType, type FrValue } from "../../../schemas-realestate-fr.js";
import { estimateFrom, scaled } from "../stats.js";
import { comparableRow, comparables, type Subject } from "./comparables.js";
import type { PriceIndex } from "./price-index.js";

/** Comparables shown: the heaviest ones; the estimate rests on all. */
const SHOWN = 8;
const AD_AREA_BAND = 0.25;

const pct = (a: number, b: number) => Math.round((a / b - 1) * 1_000) / 10;

/** Ads of homes like this one within `withinM`, one row per home: agencies repeat each other's. */
export function similarAds(subject: Subject, ads: readonly FoundAd[], withinM: number, ownId?: string): FoundAd[] {
  const seen = new Set<string>();
  return ads.filter((ad) => {
    if (ad.id === ownId || ad.type !== subject.type || !ad.priceEur || !ad.areaM2) return false;
    if (subject.areaM2 !== undefined && Math.abs(ad.areaM2 / subject.areaM2 - 1) > AD_AREA_BAND) return false;
    if (subject.rooms !== undefined && ad.rooms !== undefined && Math.abs(ad.rooms - subject.rooms) > 1) return false;
    // An ad placed by its town only, or in a disk wider than the search, may be anywhere.
    if (ad.lat === undefined || ad.lon === undefined || (ad.precisionM ?? Infinity) > withinM) return false;
    if (distanceMeters(subject.point, { lat: ad.lat, lon: ad.lon }) > withinM) return false;
    const key = [ad.priceEur, Math.round(ad.areaM2), ad.rooms ?? "", ad.furnished ?? ""].join("|");
    return !seen.has(key) && !!seen.add(key);
  });
}

/** How the ads a decision model turned away are told (ad-check.ts). */
export const leftOutNote = (n: number | undefined) => (n ? `; ${n} ad${n > 1 ? "s" : ""} nearby that ${n > 1 ? "were" : "was"} not a whole home on market terms left out` : "");

function askingPerM2(ads: readonly FoundAd[], leftOut?: number): Estimate | undefined {
  return estimateFrom(
    ads.map((ad) => ({ value: ad.priceEur! / ad.areaM2!, weight: 1 })),
    { basis: [ValueBasis.AskingPrice], method: `median of current ads for similar homes, over the same ground as the sales${leftOutNote(leftOut)}`, cap: Confidence.Medium },
  );
}

export interface ValueInput {
  subject: Subject;
  sales: readonly FoundSale[];
  index?: PriceIndex;
  ads: readonly FoundAd[];
  /** Ads a decision model turned away before these. */
  adsLeftOut?: number;
  ownAdId?: string;
  askingPriceEur?: number;
  /** An ad's blurred position: comparables are around its centre, not around the home. */
  approximate: boolean;
  today: Date;
}

export function valueOf(input: ValueInput): FrValue {
  const { subject, index } = input;
  const { used, ringM } = comparables(subject, input.sales, index, input.today);
  const perM2 = estimateFrom(
    used.map((w) => ({ value: w.adjustedPerM2, weight: w.weight })),
    {
      basis: [ValueBasis.RecordedSale, ...(index ? [ValueBasis.Index] : [])],
      method: `weighted median of ${subject.areaM2 === undefined ? "nearby" : "like-for-like"} recorded sales${index ? `, brought to ${index.latestMonth} with ${index.area}'s recorded prices` : ", not adjusted for time"}`,
      asOf: index?.latestMonth,
      // A house's price is also its land and condition; an unknown area or address leaves the choice of sales loose.
      cap: subject.areaM2 === undefined ? Confidence.Low : subject.type === FrHomeType.House || input.approximate ? Confidence.Medium : Confidence.High,
    },
  );
  const estimate = perM2 && subject.areaM2 !== undefined ? scaled(perM2, subject.areaM2, `price_per_m2 times ${subject.areaM2} m²`) : undefined;
  // The ring the sales come from: a street away may be another market.
  const asking = askingPerM2(similarAds(subject, input.ads, ringM, input.ownAdId), input.adsLeftOut);
  const level = index?.level();
  const change1y = index?.changePct(12);
  const change3y = index?.changePct(36);
  return {
    ...(estimate ? { estimate } : {}),
    ...(perM2 ? { price_per_m2: perM2 } : {}),
    comparables: used.slice(0, SHOWN).map(comparableRow),
    ...(asking ? { asking_price_per_m2: asking } : {}),
    ...(asking && perM2 ? { asking_over_sold_pct: pct(asking.value, perM2.value) } : {}),
    ...(estimate && input.askingPriceEur ? { subject_asking_vs_estimate_pct: pct(input.askingPriceEur, estimate.value) } : {}),
    ...(index && level
      ? {
          market: {
            area: index.area,
            price_per_m2: level.perM2,
            sales: level.sales,
            as_of: index.latestMonth!,
            ...(change1y !== undefined ? { change_1y_pct: change1y } : {}),
            ...(change3y !== undefined ? { change_3y_pct: change3y } : {}),
          },
        }
      : {}),
  };
}
