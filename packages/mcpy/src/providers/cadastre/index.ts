/** The land register's map, through IGN API Carto: the parcel at a point and the sections around it. Keyless. */

import { z } from "zod";
import { getRequired } from "../realestate-fr-read.js";
import type { FoundSection, Point, RealEstateFrProvider } from "../realestate-fr-types.js";
import { ProviderId } from "../types.js";
import { distanceToRings, type Ring } from "../geo.js";

const API = "https://apicarto.ign.fr/api/cadastre";
const MAX_BYTES = 15_000_000;
const METERS_PER_DEGREE = 111_320;

const ParcelsSchema = z.object({ features: z.array(z.object({ properties: z.object({ idu: z.string(), contenance: z.number().nullish() }) })) });
const PositionSchema = z.tuple([z.number(), z.number()]).rest(z.number());
const SheetsSchema = z.object({
  features: z.array(
    z.object({
      geometry: z.object({ type: z.literal("MultiPolygon"), coordinates: z.array(z.array(z.array(PositionSchema))) }),
      properties: z.object({ section: z.string(), code_dep: z.string(), code_com: z.string(), com_abs: z.string(), code_arr: z.string() }),
    }),
  ),
});

/** Paris, Lyon and Marseille number their parcels by arrondissement, filed under the city's code. */
const communeOf = (p: { code_dep: string; code_com: string; code_arr: string }) => `${p.code_dep}${p.code_arr === "000" ? p.code_com : p.code_arr}`;

function square(point: Point, radiusM: number): [number, number][] {
  const dLat = radiusM / METERS_PER_DEGREE;
  const dLon = dLat / Math.cos((point.lat * Math.PI) / 180);
  const [w, e, s, n] = [point.lon - dLon, point.lon + dLon, point.lat - dLat, point.lat + dLat];
  return [[w, s], [e, s], [e, n], [w, n], [w, s]];
}

export function cadastre(): RealEstateFrProvider {
  return {
    id: ProviderId.Cadastre,
    costPerCall: 0,
    async parcelAt(point, call) {
      const geom = JSON.stringify({ type: "Point", coordinates: [point.lon, point.lat] });
      const { features } = await getRequired({ url: `${API}/parcelle?${new URLSearchParams({ geom })}` }, ParcelsSchema, call, "cadastre");
      const p = features[0]?.properties;
      return p ? { id: p.idu, areaM2: p.contenance ?? undefined } : null;
    },
    async sectionsNear(point, radiusM, call) {
      const geom = JSON.stringify({ type: "Polygon", coordinates: [square(point, radiusM)] });
      const { features } = await getRequired({ url: `${API}/feuille?${new URLSearchParams({ geom })}`, maxBytes: MAX_BYTES }, SheetsSchema, call, "cadastre");
      // A section may be drawn on several sheets: it is as near as its nearest one.
      const found = new Map<string, FoundSection>();
      for (const { geometry, properties: p } of features) {
        const section = { citycode: communeOf(p), code: `${p.com_abs}${p.section.padStart(2, "0")}` };
        const distanceM = Math.min(...geometry.coordinates.map((rings) => distanceToRings(point, rings as unknown as Ring[])));
        const key = `${section.citycode}:${section.code}`;
        if (distanceM <= radiusM && distanceM < (found.get(key)?.distanceM ?? Infinity)) found.set(key, { ...section, distanceM: Math.round(distanceM) });
      }
      return [...found.values()].sort((a, b) => a.distanceM - b.distanceM);
    },
  };
}
