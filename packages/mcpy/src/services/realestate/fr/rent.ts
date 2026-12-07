/** What the home would rent for: the official indicator and current ads made into one figure, bounded by any cap. */

import type { FoundAd, FoundRentIndicator } from "../../../providers/realestate-fr-types.js";
import { Confidence, ValueBasis, type Estimate } from "../../../schemas-realestate.js";
import type { FrRent, FrRentCap } from "../../../schemas-realestate-fr.js";
import type { Subject } from "./comparables.js";
import { atMost, estimateFrom, median, MIN_EVIDENCE, rounder, scaled } from "../stats.js";
import { leftOutNote, similarAds } from "./value.js";

/** Ads needed for the local sample to weigh as much as the official indicator. */
const EVEN_WEIGHT_ADS = 8;
/** €/m²/month: below is a parking space, above a let priced by the night. */
const PER_M2_BAND: readonly [number, number] = [3, 150];
/** Rentals are fewer than sales: the neighbourhood, not the street. */
export const ADS_WITHIN_M = 1_500;
const euro1 = rounder(1);

const perM2 = (ads: readonly FoundAd[]) => ads.map((ad) => ({ value: ad.priceEur! / ad.areaM2!, weight: 1 })).filter((i) => i.value >= PER_M2_BAND[0] && i.value <= PER_M2_BAND[1]);

function fromAds(ads: readonly FoundAd[], kind: string, leftOut?: number): Estimate | undefined {
  return estimateFrom(perM2(ads), { basis: [ValueBasis.AskingPrice], method: `median of current ${kind} ads for similar homes nearby, charges included${leftOutNote(leftOut)}`, digits: 1, cap: Confidence.Medium });
}

/** The indicator and the ads, each weighed by how much it knows about this street. */
function blend(indicator: FoundRentIndicator, ads: Estimate | undefined): Estimate {
  const official = { basis: [ValueBasis.OfficialReference], method: `${indicator.year} official asking rent for the town, charges included, unfurnished` };
  // The indicator's interval is for one home anywhere in the town: wide on purpose.
  if (!ads) return { ...official, value: euro1(indicator.perM2), low: euro1(indicator.low), high: euro1(indicator.high), confidence: Confidence.Low, evidence: 1 };
  const w = ads.evidence / (ads.evidence + EVEN_WEIGHT_ADS);
  const mix = (local: number, town: number) => euro1(local * w + town * (1 - w));
  return {
    value: mix(ads.value, indicator.perM2),
    low: mix(ads.low, indicator.low),
    high: mix(ads.high, indicator.high),
    confidence: atMost(ads.confidence, Confidence.Medium),
    basis: [ValueBasis.AskingPrice, ValueBasis.OfficialReference],
    // The official figure counts once: its thousands of ads are the town's, not this street's.
    evidence: ads.evidence + 1,
    method: `${ads.evidence} current ads nearby (${Math.round(w * 100)}%) and the ${indicator.year} official asking rent for the town, charges included`,
  };
}

/** Rent without charges over rent with them, from the ads that state both. */
function chargesShare(ads: readonly FoundAd[]): number | undefined {
  const shares = ads.flatMap((ad) => (ad.rentWithoutCharges && ad.priceEur && ad.rentWithoutCharges <= ad.priceEur ? [ad.rentWithoutCharges / ad.priceEur] : []));
  return shares.length >= MIN_EVIDENCE ? median(shares) : undefined;
}

export interface RentInput {
  subject: Subject;
  indicator?: FoundRentIndicator | null;
  ads: readonly FoundAd[];
  /** Ads a decision model turned away before these. */
  adsLeftOut?: number;
  cap?: FrRentCap;
  valueEur?: number;
  ownAdId?: string;
}

export function rentOf(input: RentInput): FrRent {
  const { subject, cap } = input;
  const ads = similarAds(subject, input.ads, ADS_WITHIN_M, input.ownAdId);
  const local = fromAds(ads.filter((ad) => ad.furnished === false), "unfurnished rental", input.adsLeftOut);
  const unfurnished = input.indicator ? blend(input.indicator, local) : local;
  const furnished = fromAds(ads.filter((ad) => ad.furnished === true), "furnished rental", input.adsLeftOut);
  const area = subject.areaM2;
  const monthly = (e: Estimate | undefined) => (e && area !== undefined ? scaled(e, area, `per m² times ${area} m²`) : undefined);
  const monthlyUnfurnished = monthly(unfurnished);
  const monthlyFurnished = monthly(furnished);

  const share = chargesShare(ads);
  const bare = monthlyUnfurnished && share !== undefined ? monthlyUnfurnished.value * share : undefined;
  const capped = cap?.unfurnished_eur_month;
  const kept = monthlyUnfurnished ? Math.min(bare ?? monthlyUnfurnished.value, capped ?? Infinity) : undefined;
  return {
    ...(monthlyUnfurnished ? { unfurnished: monthlyUnfurnished } : {}),
    ...(unfurnished ? { unfurnished_per_m2: unfurnished } : {}),
    ...(monthlyFurnished ? { furnished: monthlyFurnished } : {}),
    ...(furnished ? { furnished_per_m2: furnished } : {}),
    ...(cap ? { cap } : {}),
    ...(bare !== undefined && capped !== undefined ? { cap_binds: bare > capped } : {}),
    ...(kept !== undefined && input.valueEur ? { gross_yield_pct: Math.round(((kept * 12) / input.valueEur) * 1_000) / 10 } : {}),
  };
}
