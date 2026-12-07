/** ADEME's register of energy diagnoses (DPE) since July 2021: one row per diagnosis, so a flat done twice is there twice. */

import { z } from "zod";
import { DpeClassSchema } from "../../schemas-realestate-fr.js";
import { classify, getRequired, HEATING_ENERGY, HEATING_SYSTEM, optDay, optNumber, optText } from "../realestate-fr-read.js";
import type { FoundDiagnosis, RealEstateFrProvider } from "../realestate-fr-types.js";
import { ProviderId } from "../types.js";

const API = "https://data.ademe.fr/data-fair/api/v1/datasets/meg-83tjwtg8dyz4vv7h1dqe/lines";
const MAX_ROWS = 200;

const letter = DpeClassSchema.optional().catch(undefined);
const RowSchema = z.object({
  numero_dpe: z.string(),
  date_etablissement_dpe: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
  date_fin_validite_dpe: optDay,
  etiquette_dpe: letter,
  etiquette_ges: letter,
  conso_5_usages_par_m2_ep: optNumber,
  surface_habitable_logement: optNumber,
  type_batiment: optText,
  complement_adresse_logement: optText,
  annee_construction: optNumber,
  type_energie_principale_chauffage: optText,
  type_installation_chauffage: optText,
  cout_total_5_usages: optNumber,
});
const COLUMNS = Object.keys(RowSchema.shape).join(",");

const FLOOR: readonly [RegExp, (m: RegExpMatchArray) => number][] = [
  [/\b(?:rdc|rez[- ]de[- ]chauss[ée]e)\b/i, () => 0],
  [/\bR\s*\+\s*(\d{1,2})\b/i, (m) => Number(m[1])],
  // "1er étage", "3ème étage", and the typos diagnosticians make of étage.
  [/\b(\d{1,2})\s*(?:er|ère|e|è|ème|eme)?\s*[ée]\w{0,2}age\b/i, (m) => Number(m[1])],
  [/(?:[ée]tage|niveau)\s*:?\s*(\d{1,2})\b/i, (m) => Number(m[1])],
];

/** Floor and door as the diagnostician typed them: the register's own floor field reads 0 for everyone. */
export function locate(text: string | undefined): Pick<FoundDiagnosis, "floor" | "door"> {
  if (!text) return {};
  const match = FLOOR.map(([re, read]) => [text.match(re), read] as const).find(([m]) => m);
  const door = /\bdroite\b/i.test(text) ? "right" : /\bgauche\b/i.test(text) ? "left" : /\bmilieu\b|\bface\b/i.test(text) ? "middle" : undefined;
  return { ...(match ? { floor: match[1](match[0]!) } : {}), ...(door ? { door } : {}) };
}

export function ademe(): RealEstateFrProvider {
  return {
    id: ProviderId.Ademe,
    costPerCall: 0,
    async diagnoses(addressId, call) {
      const params = new URLSearchParams({ qs: `identifiant_ban:"${addressId.replace(/["\\]/g, "")}"`, size: String(MAX_ROWS), select: COLUMNS });
      const { results } = await getRequired({ url: `${API}?${params}` }, z.object({ results: z.array(RowSchema) }), call, "ADEME");
      return results.map((r): FoundDiagnosis => ({
        id: r.numero_dpe,
        date: r.date_etablissement_dpe.slice(0, 10),
        validUntil: r.date_fin_validite_dpe,
        energyClass: r.etiquette_dpe,
        emissionsClass: r.etiquette_ges,
        primaryEnergyKwhM2: r.conso_5_usages_par_m2_ep,
        areaM2: r.surface_habitable_logement,
        ...locate(r.complement_adresse_logement),
        type: r.type_batiment === "maison" ? "house" : r.type_batiment === "appartement" ? "apartment" : undefined,
        constructionYear: r.annee_construction,
        heatingEnergy: classify(r.type_energie_principale_chauffage, HEATING_ENERGY),
        heatingSystem: classify(r.type_installation_chauffage, HEATING_SYSTEM),
        costEurYear: r.cout_total_5_usages,
        wholeBuilding: r.type_batiment === "immeuble",
      }));
    },
  };
}
