/** Bien'ici's public JSON (what its own site calls): live sale and rental ads, at positions blurred to a disk. Free. */

import { z } from "zod";
import { DpeClassSchema, Transaction } from "../../schemas-realestate-fr.js";
import { clip } from "../../content/text.js";
import { getJson } from "../json-get.js";
import { getRequired, optBool, optNumber, optText } from "../realestate-fr-read.js";
import type { FoundAd, RealEstateFrProvider } from "../realestate-fr-types.js";
import { ProviderId, type ProviderCall } from "../types.js";

const SITE = "https://www.bienici.com";
const SUGGEST = "https://res.bienici.com/suggest.json";
/** A city lists thousands: the newest ones are a sample that does not depend on price, and 300 weigh about 2.5 MB. */
const MAX_ADS = 300;
/**
 * The start of an agency's text: what the home is (a cellar sold as a one-room
 * flat, a life annuity, bare ownership) comes first, and the rest costs tokens.
 */
const DESCRIPTION_CHARS = 700;
/** Ads without a date carry the epoch. */
const EARLIEST = "2000-01-01";

const letter = DpeClassSchema.optional().catch(undefined);
const AdSchema = z.object({
  id: z.string(),
  adType: z.string(),
  propertyType: z.string(),
  title: optText,
  description: optText,
  postalCode: optText,
  city: optText,
  price: optNumber,
  surfaceArea: optNumber,
  landSurfaceArea: optNumber,
  roomsQuantity: optNumber,
  bedroomsQuantity: optNumber,
  floor: optNumber,
  hasElevator: optBool,
  hasCellar: optBool,
  hasBalcony: optBool,
  parkingPlacesQuantity: optNumber,
  yearOfConstruction: optNumber,
  energyClassification: letter,
  greenhouseGazClassification: letter,
  energyValue: optNumber,
  annualCondominiumFees: optNumber,
  rentWithoutCharges: optNumber,
  charges: optNumber,
  isFurnished: optBool,
  publicationDate: optText,
  priceHasDecreased: optBool,
  blurInfo: z
    .object({ type: optText, radius: optNumber, position: z.object({ lat: z.number(), lon: z.number() }).optional().catch(undefined) })
    .optional()
    .catch(undefined),
});
const SuggestSchema = z.array(z.object({ insee_codes: z.array(z.string()).nullish(), postalCodes: z.array(z.string()).nullish(), zoneIds: z.array(z.string()).nullish() }));

const TYPES: Readonly<Record<string, FoundAd["type"]>> = { flat: "apartment", house: "house" };
/** Agencies write their text as HTML fragments: line breaks, a few entities. */
function plainText(html: string | undefined): string | undefined {
  const text = html
    ?.replace(/<br\s*\/?>|<\/p>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(?:nbsp|#160);/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
  return text ? clip(text, DESCRIPTION_CHARS) : undefined;
}

/** Agencies write 0 for fees and years they do not state. */
const positive = (n: number | undefined) => (n && n > 0 ? n : undefined);

export function toAd(ad: z.infer<typeof AdSchema>): FoundAd {
  const published = ad.publicationDate?.slice(0, 10);
  return {
    id: ad.id,
    url: `${SITE}/annonce/${ad.id}`,
    transaction: ad.adType === "rent" ? Transaction.Rent : Transaction.Sale,
    type: TYPES[ad.propertyType],
    title: ad.title,
    description: plainText(ad.description),
    priceEur: positive(ad.price),
    areaM2: positive(ad.surfaceArea),
    landM2: positive(ad.landSurfaceArea),
    rooms: positive(ad.roomsQuantity),
    bedrooms: positive(ad.bedroomsQuantity),
    floor: ad.floor,
    elevator: ad.hasElevator,
    balcony: ad.hasBalcony,
    cellar: ad.hasCellar,
    parking: ad.parkingPlacesQuantity === undefined ? undefined : ad.parkingPlacesQuantity > 0,
    constructionYear: positive(ad.yearOfConstruction),
    energyClass: ad.energyClassification,
    emissionsClass: ad.greenhouseGazClassification,
    primaryEnergyKwhM2: positive(ad.energyValue),
    feesEurYear: positive(ad.annualCondominiumFees),
    postcode: ad.postalCode,
    city: ad.city,
    lat: ad.blurInfo?.position?.lat,
    lon: ad.blurInfo?.position?.lon,
    precisionM: ad.blurInfo?.type === "exact" ? 0 : ad.blurInfo?.radius,
    published: published && published >= EARLIEST ? published : undefined,
    priceDropped: ad.priceHasDecreased,
    rentWithoutCharges: positive(ad.rentWithoutCharges),
    charges: positive(ad.charges),
    furnished: ad.isFurnished,
  };
}

/** The site's own zone for a town: the one with its INSEE code, else one with its postcode. */
async function zoneFor(postcode: string, citycode: string, call: ProviderCall): Promise<string | undefined> {
  const zones = await getRequired({ url: `${SUGGEST}?${new URLSearchParams({ q: postcode })}` }, SuggestSchema, call, "Bien'ici");
  const usable = zones.filter((z) => z.zoneIds?.length);
  const hit = usable.find((z) => z.insee_codes?.includes(citycode)) ?? usable.find((z) => z.postalCodes?.includes(postcode));
  return hit?.zoneIds?.[0];
}

export function bienici(): RealEstateFrProvider {
  return {
    id: ProviderId.Bienici,
    costPerCall: 0,
    async ads(search, call) {
      const zone = await zoneFor(search.postcode, search.citycode, call);
      if (!zone) return [];
      const filters = {
        size: MAX_ADS,
        from: 0,
        // Without it the cheapest come first, and a cut list is the cheapest ads only (Nice, 2026-11-29: half the real median).
        sortBy: "publicationDate",
        sortOrder: "desc",
        filterType: search.transaction === Transaction.Rent ? "rent" : "buy",
        propertyType: [search.type === "house" ? "house" : "flat"],
        onTheMarket: [true],
        zoneIdsByTypes: { zoneIds: [zone] },
        ...(search.minAreaM2 ? { minArea: Math.floor(search.minAreaM2) } : {}),
        ...(search.maxAreaM2 ? { maxArea: Math.ceil(search.maxAreaM2) } : {}),
      };
      const url = `${SITE}/realEstateAds.json?${new URLSearchParams({ filters: JSON.stringify(filters) })}`;
      const { realEstateAds } = await getRequired({ url }, z.object({ realEstateAds: z.array(z.unknown()) }), call, "Bien'ici");
      return realEstateAds.flatMap((raw) => {
        const ad = AdSchema.safeParse(raw);
        return ad.success ? [toAd(ad.data)] : [];
      });
    },
    async ad(id, call) {
      // A removed ad answers 404 with an empty body.
      const body = await getJson({ url: `${SITE}/realEstateAd.json?${new URLSearchParams({ id })}`, headers: { accept: "application/json" }, notFound: [404, 410] }, AdSchema, call, "Bien'ici");
      return body ? toAd(body) : null;
    },
  };
}
