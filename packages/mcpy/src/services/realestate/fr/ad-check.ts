/**
 * Which current ads are what they claim: a whole home of this type, on
 * market terms. Portals file cellars, parking spaces, life annuities and
 * rooms in a flatshare as flats, and size bands miss them when they are
 * near the home's size. A decision model reads each ad (services/judge.ts);
 * ads it calls something else leave the asking prices and rents. Checking
 * is extra: without a model, or when it fails, every ad is kept.
 */

import type { CallScope, Engine } from "../../../engine/engine.js";
import type { FoundAd } from "../../../providers/realestate-fr-types.js";
import { FrHomeType, Transaction } from "../../../schemas-realestate-fr.js";
import { distanceMeters } from "../../../providers/geo.js";
import { judgeEach, type YesNoEach } from "../../judge.js";
import type { Subject } from "./comparables.js";
import { similarAds } from "./value.js";

/** Below it, an ad is not taken for a home. As in shopping, where 0.5 let in 0 of 32 wrong listings. */
const MIN_WHOLE_HOME = 0.5;
/** The nearest ads are the ones the figures rest on; past these, ads are kept unchecked (12 a call, 5 calls). */
const MAX_CHECKED = 60;

const NAMES: Record<FrHomeType, string> = { [FrHomeType.Apartment]: "flat", [FrHomeType.House]: "house" };

/** The questions as measured on labelled ads (test/live/ad-check.live.test.ts). */
export function adQuestion(type: FrHomeType, transaction: Transaction): YesNoEach<FoundAd> {
  const home = NAMES[type];
  const ask =
    transaction === Transaction.Rent
      ? (id: string) =>
          `Is ad ${id} the rental of a whole ${home} to live in, on an ordinary lease? Answer no for a room in a shared home or coliving, a cellar, parking space, garage or storage room, a holiday or short-stay let, a student or senior residence room with services, or business premises.`
      : (id: string) =>
          `Is ad ${id} the sale of a whole ${home} to live in, in full ownership, at an ordinary price? Answer no for a cellar, parking space, garage, storage room or plot of land, a share or a room of a home, a life annuity sale (viager), bare ownership (nue-propriété) or a sale paid by instalments (vente à terme), a unit in a managed student, business, tourist or senior residence sold with its commercial lease, an auction, or business premises.`;
  return {
    label: "ads",
    show: (ad) => ({
      ...(ad.title ? { title: ad.title } : {}),
      ...(ad.priceEur ? { price_eur: ad.priceEur } : {}),
      ...(ad.areaM2 ? { area_m2: ad.areaM2 } : {}),
      ...(ad.rooms ? { rooms: ad.rooms } : {}),
      ...(ad.description ? { text: ad.description } : {}),
    }),
    ask,
  };
}

export interface CheckedAds {
  /** The ads given, without those the model called something else. */
  ads: FoundAd[];
  /** How many were left out. */
  leftOut: number;
  /** A model was there and left some of the ads that matter unchecked. */
  failed: boolean;
}

/** The ads within `withinM` that could enter a figure are checked, nearest first; the rest pass through. */
export async function checkAds(
  engine: Engine,
  scope: CallScope,
  subject: Subject,
  ads: readonly FoundAd[],
  transaction: Transaction,
  withinM: number,
  ownAdId?: string,
): Promise<CheckedAds> {
  const near = (ad: FoundAd) => distanceMeters(subject.point, { lat: ad.lat!, lon: ad.lon! });
  const candidates = similarAds(subject, ads, withinM, ownAdId)
    .sort((a, b) => near(a) - near(b))
    .slice(0, MAX_CHECKED);
  const judged = candidates.length ? await judgeEach(engine, candidates, adQuestion(subject.type, transaction), scope) : undefined;
  if (!judged) return { ads: [...ads], leftOut: 0, failed: false };
  const out = new Set(candidates.filter((_, i) => (judged.scores[i] ?? 1) < MIN_WHOLE_HOME).map((ad) => ad.id));
  return { ads: ads.filter((ad) => !out.has(ad.id)), leftOut: out.size, failed: judged.scored < candidates.length };
}
