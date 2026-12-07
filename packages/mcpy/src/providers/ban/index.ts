/** Base Adresse Nationale, through the IGN geocoder: addresses to points and back. Keyless. */

import { z } from "zod";
import { getRequired } from "../realestate-fr-read.js";
import type { FoundPlace, RealEstateFrProvider } from "../realestate-fr-types.js";
import { ProviderId } from "../types.js";

const API = "https://data.geopf.fr/geocodage";
const MAX_CANDIDATES = 5;

const AnswerSchema = z.object({
  features: z.array(
    z.object({
      geometry: z.object({ coordinates: z.tuple([z.number(), z.number()]) }),
      properties: z.object({
        id: z.string(),
        label: z.string(),
        score: z.number().catch(0),
        type: z.enum(["housenumber", "street", "locality", "municipality"]),
        postcode: z.string(),
        citycode: z.string(),
        city: z.string(),
      }),
    }),
  ),
});

const places = (answer: z.infer<typeof AnswerSchema>): FoundPlace[] =>
  answer.features.map(({ geometry, properties: p }) => ({ id: p.id, label: p.label, kind: p.type, score: p.score, postcode: p.postcode, citycode: p.citycode, city: p.city, lat: geometry.coordinates[1], lon: geometry.coordinates[0] }));

export function ban(): RealEstateFrProvider {
  return {
    id: ProviderId.Ban,
    costPerCall: 0,
    async search(query, call) {
      // The geocoder refuses a query longer than 200 characters.
      const params = new URLSearchParams({ q: query.slice(0, 200), limit: String(MAX_CANDIDATES) });
      return places(await getRequired({ url: `${API}/search?${params}` }, AnswerSchema, call, "BAN"));
    },
    async reverse(point, call) {
      const params = new URLSearchParams({ lat: String(point.lat), lon: String(point.lon), index: "address", limit: "1" });
      return places(await getRequired({ url: `${API}/reverse?${params}` }, AnswerSchema, call, "BAN"))[0] ?? null;
    },
  };
}
