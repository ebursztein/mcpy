/**
 * Rent caps (encadrement des loyers) of every controlled territory, from the
 * orders compiled as open data by Loyer Conforme (ODbL, data.gouv.fr dataset
 * 6ae8f2542e9279275dbad53a): towns, zone outlines, and each order's maximum
 * rents. Paris 2025 (2,560 rents and their zones) matched the city's own data
 * exactly on 2026-11-29.
 */

import { z } from "zod";
import { getRequired, optNumber, optText, tableRows } from "../realestate-fr-read.js";
import type { RealEstateFrProvider } from "../realestate-fr-types.js";
import { ProviderId } from "../types.js";

const TOWNS = "da44ea17-aa88-4991-a711-d7be981bcadb";
const RENTS = "aa1212cb-54c9-45e9-b6f4-3aad6386dcd7";
const ZONES_URL = "https://loyerconforme.com/open-data/encadrement-des-loyers/zonages.geojson";

const TownSchema = z.object({ territoire: z.string(), territoire_nom: z.string(), zones: optText });
const RentSchema = z.object({
  date_debut: z.string(),
  date_fin: z.string(),
  type_logement: optText,
  nombre_pieces: z.number().int(),
  annee_construction_min: optNumber,
  annee_construction_max: optNumber,
  meuble: z.boolean(),
  loyer_reference_majore: z.number().positive(),
  source_url: optText,
});
const ring = z.array(z.tuple([z.number(), z.number()]).rest(z.number()).transform(([lon, lat]): [number, number] => [lon, lat]));
const ZonesSchema = z.object({
  features: z.array(
    z.object({
      properties: z.object({ territoire: z.string(), zone: z.coerce.string(), zonage_debut: z.string(), zonage_fin: z.string() }),
      geometry: z.discriminatedUnion("type", [z.object({ type: z.literal("Polygon"), coordinates: z.array(ring) }), z.object({ type: z.literal("MultiPolygon"), coordinates: z.array(z.array(ring)) })]),
    }),
  ),
});

export function rentCapsFr(): RealEstateFrProvider {
  return {
    id: ProviderId.RentCapsFr,
    costPerCall: 0,
    async capTown(citycode, call) {
      const [t] = await tableRows(TOWNS, { code_insee__exact: citycode }, TownSchema, call, "rent caps");
      return t ? { territory: t.territoire, name: t.territoire_nom, zones: t.zones?.split("|").filter(Boolean) ?? [] } : null;
    },
    async capZones(territory, call) {
      const { features } = await getRequired({ url: ZONES_URL }, ZonesSchema, call, "rent caps");
      return features
        .filter((f) => f.properties.territoire === territory)
        .map(({ properties: p, geometry: g }) => ({ zone: p.zone, from: p.zonage_debut, until: p.zonage_fin, polygons: g.type === "Polygon" ? [g.coordinates] : g.coordinates }));
    },
    async capRows(query, call) {
      // The table API's `less` and `greater` include the bound.
      const filters = { territoire__exact: query.territory, zone__exact: query.zone, date_debut__less: query.day, date_fin__greater: query.day };
      const rows = await tableRows(RENTS, filters, RentSchema, call, "rent caps");
      return rows.map((r) => ({
        from: r.date_debut,
        until: r.date_fin,
        rooms: r.nombre_pieces,
        homeType: r.type_logement === "maison" ? ("house" as const) : r.type_logement === "appartement" ? ("apartment" as const) : undefined,
        builtFrom: r.annee_construction_min,
        builtUntil: r.annee_construction_max,
        furnished: r.meuble,
        maxPerM2: r.loyer_reference_majore,
        sourceUrl: r.source_url,
      }));
    },
  };
}
