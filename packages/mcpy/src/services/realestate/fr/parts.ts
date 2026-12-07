/**
 * Asking the French sources, part by part: each part is cached on its own
 * terms (a deed a day, an ad an hour, a building a month), so two flats of one
 * street share everything but themselves. A source that does not answer fails
 * its part only.
 */

import { z } from "zod";
import { cacheSpace, CacheName, requiredFields, type CacheSpace } from "../../../cache/spaces.js";
import { AttemptOutcome, CacheStatus, ErrorCode } from "../../../enums.js";
import { McpyError } from "../../../errors.js";
import type { CallScope, Engine } from "../../../engine/engine.js";
import type {
  FoundAd,
  FoundBuilding,
  FoundCapRow,
  FoundCapTown,
  FoundCapZone,
  FoundCondominium,
  FoundDiagnosis,
  FoundParcel,
  FoundPlace,
  FoundPlanning,
  FoundPriceSeries,
  FoundRentIndicator,
  FoundRisk,
  FoundSale,
  FoundSection,
  RealEstateFrPart,
  RealEstateFrProvider,
} from "../../../providers/realestate-fr-types.js";
import type { ProviderCall } from "../../../providers/types.js";

const HOUR = 3_600;
const DAY = 86_400;

/** One kind of question: where its answers are kept, how long. */
interface Part<T> {
  space: CacheSpace<T>;
  /** Also the oldest answer served, whatever max_age allows: an ad is never older than an hour. */
  ttlSeconds: number;
}

const part = <T>(name: CacheName, schema: z.ZodType<T>, ttlSeconds: number): Part<T> => ({ space: cacheSpace(name, schema), ttlSeconds });
const text = z.string().min(1);

const PlaceSchema = requiredFields<FoundPlace>({ id: text, label: text, citycode: text, lat: z.number(), lon: z.number() });
const AdSchema = requiredFields<FoundAd>({ id: text, url: text, transaction: text });

export const Parts = {
  places: part(CacheName.FrPlace, z.array(PlaceSchema), 30 * DAY),
  parcel: part(CacheName.FrParcel, requiredFields<FoundParcel>({ id: text }).nullable(), 30 * DAY),
  sections: part(CacheName.FrSections, z.array(requiredFields<FoundSection>({ citycode: text, code: text, distanceM: z.number() })), 30 * DAY),
  building: part(CacheName.FrBuilding, requiredFields<FoundBuilding>({ parcelIds: z.array(z.string()) }).nullable(), 30 * DAY),
  condominium: part(CacheName.FrCondominium, requiredFields<FoundCondominium>({}).nullable(), 7 * DAY),
  diagnoses: part(CacheName.FrDiagnoses, z.array(requiredFields<FoundDiagnosis>({ id: text, date: text, wholeBuilding: z.boolean() })), 7 * DAY),
  sales: part(CacheName.FrSales, z.array(requiredFields<FoundSale>({ id: text, date: text, parcelId: text, armsLength: z.boolean() })), 7 * DAY),
  prices: part(CacheName.FrPrices, requiredFields<FoundPriceSeries>({ area: text, months: z.array(requiredFields<FoundPriceSeries["months"][number]>({ month: text })) }), 7 * DAY),
  risks: part(CacheName.FrRisks, z.array(requiredFields<FoundRisk>({ hazard: text, address: text, town: text })), 30 * DAY),
  planning: part(CacheName.FrPlanning, requiredFields<FoundPlanning>({ zones: z.array(z.unknown()), constraints: z.array(z.unknown()) }), 30 * DAY),
  rentIndicator: part(CacheName.FrRentIndicator, requiredFields<FoundRentIndicator>({ perM2: z.number() }).nullable(), 30 * DAY),
  capTown: part(CacheName.FrCapTown, requiredFields<FoundCapTown>({ territory: text, zones: z.array(z.string()) }).nullable(), 7 * DAY),
  capZones: part(CacheName.FrCapZones, z.array(requiredFields<FoundCapZone>({ zone: text, polygons: z.array(z.unknown()) })), 7 * DAY),
  capRows: part(CacheName.FrCapRows, z.array(requiredFields<FoundCapRow>({ rooms: z.number(), furnished: z.boolean(), maxPerM2: z.number() })), DAY),
  ads: part(CacheName.FrAds, z.array(AdSchema), HOUR),
  ad: part(CacheName.FrAd, AdSchema.nullable(), HOUR),
} as const;

/** One call's way to ask the sources, keeping count of what it took. */
export class FrSources {
  attempts = 0;
  misses = 0;
  readonly served = new Map<string, string>();
  private readonly deadlineAt: number;

  constructor(
    private readonly engine: Engine,
    private readonly scope: CallScope,
    private readonly maxAgeSeconds: number,
  ) {
    this.deadlineAt = Date.now() + engine.limits.deadlineMs;
  }

  get cacheStatus(): CacheStatus {
    return this.maxAgeSeconds === 0 ? CacheStatus.Bypass : this.misses ? CacheStatus.Miss : CacheStatus.Hit;
  }

  /** Ask for one part; throws an McpyError when no source can answer it. */
  async ask<T>(p: Part<T>, method: RealEstateFrPart, id: string, run: (provider: RealEstateFrProvider, call: ProviderCall) => Promise<T>): Promise<T> {
    const providers = this.engine.realEstateFrProviders.filter((s) => s[method]);
    if (!providers.length) throw new McpyError(ErrorCode.NoProviders, "no real estate source is configured for this");
    const served = await this.engine.cached(p.space, id, () => p.ttlSeconds, Math.min(this.maxAgeSeconds, p.ttlSeconds), this.scope, () =>
      this.engine.chain(providers, run, () => ({ outcome: AttemptOutcome.Ok }), this.deadlineAt, this.scope),
    );
    this.note(method, served);
    return served.value;
  }

  /** Count an answer, whichever way it came. */
  note(method: RealEstateFrPart, served: { attempts: number; cache: CacheStatus; provider: string }): void {
    this.attempts += served.attempts;
    if (served.cache !== CacheStatus.Hit) this.misses++;
    if (served.provider) this.served.set(method, served.provider);
  }
}

/** A point as a cache id: about a metre. */
export const pointId = (p: { lat: number; lon: number }) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
