/** Where the home is: an address, a point or an ad's blurred position, resolved to one place and its parcel. */

import { ErrorCode } from "../../../enums.js";
import { McpyError } from "../../../errors.js";
import { distanceMeters } from "../../../providers/geo.js";
import type { FoundAd, FoundBuilding, FoundParcel, FoundPlace, Point } from "../../../providers/realestate-fr-types.js";
import { PlacePrecision, type FrPlace, type FrPropertyQuery } from "../../../schemas-realestate-fr.js";
import { Parts, pointId, type FrSources } from "./parts.js";

/** Below this the geocoder is guessing. */
const MIN_SCORE = 0.5;
/** Another address this close in score is one the caller may have meant. */
const AMBIGUOUS_GAP = 0.05;
/** An address further than this from the point asked about is a neighbour's. */
const MAX_ADDRESS_M = 30;
/** A disk wider than this tells the neighbourhood, not the street: comparables around its centre would mislead. */
const MAX_DISK_M = 500;

export interface Located {
  found: FoundPlace;
  point: Point;
  precision: PlacePrecision;
  precisionM?: number;
  alternatives: string[];
}

const search = (s: FrSources, query: string) => s.ask(Parts.places, "search", `q:${query.toLowerCase().replace(/\s+/g, " ")}`, (p, call) => p.search!(query, call));
const reverse = (s: FrSources, point: Point) => s.ask(Parts.places, "reverse", `p:${pointId(point)}`, async (p, call) => [await p.reverse!(point, call)].filter((f): f is FoundPlace => f !== null));

async function byAddress(s: FrSources, address: string): Promise<Located> {
  const candidates = await search(s, address);
  const [best, ...others] = candidates;
  if (!best || best.score < MIN_SCORE) throw new McpyError(ErrorCode.NotFound, "address not found in France", candidates.slice(0, 3).map((c) => `did you mean: ${c.label}`));
  if (best.kind === "municipality") throw new McpyError(ErrorCode.InvalidInput, "invalid input", [`address: "${best.label}" is a town; pass the street and number of the home`]);
  // A street and its own numbers are one answer; the same street in another town is not.
  const alternatives = others.filter((o) => best.score - o.score <= AMBIGUOUS_GAP && o.citycode !== best.citycode).map((o) => `${o.label}`);
  return { found: best, point: best, precision: best.kind === "housenumber" ? PlacePrecision.Address : PlacePrecision.Nearby, alternatives };
}

async function byPoint(s: FrSources, point: Point, radiusM?: number): Promise<Located | undefined> {
  const [found] = await reverse(s, point);
  if (!found) return undefined;
  if (radiusM) return { found: { ...found, label: `${found.postcode} ${found.city}` }, point, precision: radiusM <= MAX_DISK_M ? PlacePrecision.Nearby : PlacePrecision.Town, precisionM: radiusM, alternatives: [] };
  const exact = found.kind === "housenumber" && distanceMeters(point, found) <= MAX_ADDRESS_M;
  return { found, point, precision: exact ? PlacePrecision.Address : PlacePrecision.Nearby, alternatives: [] };
}

async function byTown(s: FrSources, ad: FoundAd): Promise<Located | undefined> {
  const query = [ad.postcode, ad.city].filter(Boolean).join(" ");
  if (!query) return undefined;
  const candidates = (await search(s, query)).filter((c) => c.kind === "municipality");
  const found = candidates.find((c) => c.postcode === ad.postcode) ?? candidates[0];
  return found && { found, point: found, precision: PlacePrecision.Town, alternatives: [] };
}

/** The caller's own address or point first; an ad's position only without one. */
export async function locate(s: FrSources, input: FrPropertyQuery, ad: FoundAd | undefined): Promise<Located> {
  if (input.address) return byAddress(s, input.address);
  const located =
    input.lat !== undefined
      ? await byPoint(s, { lat: input.lat, lon: input.lon! })
      : ad?.lat !== undefined && ad.lon !== undefined
        ? await byPoint(s, { lat: ad.lat, lon: ad.lon }, ad.precisionM ?? MAX_DISK_M)
        : ad && (await byTown(s, ad));
  if (!located) throw new McpyError(ErrorCode.NotFound, input.lat !== undefined ? "no French address near this point" : "the listing does not say where the home is; pass its address");
  return located;
}

/** Overseas départements have three characters. */
export const departmentOf = (citycode: string) => citycode.slice(0, citycode.startsWith("97") ? 3 : 2);

/** The parcel at the point, else the one the building stands on (an address's point is often on the street). */
export function parcelOf(parcel: FoundParcel | null | undefined, building: FoundBuilding | null | undefined): FoundParcel | undefined {
  if (building?.parcelIds.length && (!parcel || !building.parcelIds.includes(parcel.id))) return { id: building.parcelIds[0]! };
  return parcel ?? undefined;
}

export function placeRow(l: Located, parcel: FoundParcel | undefined): FrPlace {
  const exact = l.precision === PlacePrecision.Address;
  return {
    label: l.found.label,
    precision: l.precision,
    ...(l.precisionM !== undefined ? { precision_m: l.precisionM } : {}),
    lat: l.point.lat,
    lon: l.point.lon,
    postcode: l.found.postcode,
    city: l.found.city,
    citycode: l.found.citycode,
    department: departmentOf(l.found.citycode),
    ...(exact && parcel ? { parcel_id: parcel.id, ...(parcel.areaM2 ? { parcel_area_m2: parcel.areaM2 } : {}) } : {}),
    ...(l.alternatives.length ? { alternatives: l.alternatives } : {}),
  };
}
