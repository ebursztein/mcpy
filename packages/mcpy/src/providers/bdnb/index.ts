/**
 * Base de données nationale des bâtiments (CSTB), open API: what stands at an
 * address. Queried by exact keys only: wildcard filters time out server-side.
 */

import { z } from "zod";
import { classify, getRequired, HEATING_ENERGY, HEATING_SYSTEM, optBool, optNumber, optText } from "../realestate-fr-read.js";
import type { RealEstateFrProvider } from "../realestate-fr-types.js";
import { ProviderId } from "../types.js";

const API = "https://api.bdnb.io/v1/bdnb/donnees";

const LinksSchema = z.array(z.object({ batiment_groupe_id: z.string(), fiabilite: z.number().nullish() }));
const BuildingSchema = z.object({
  usage_niveau_1_txt: optText,
  annee_construction: optNumber,
  nb_niveau: optNumber,
  nb_log: optNumber,
  l_parcelle_id: z.array(z.string()).nullish(),
  type_isolation_mur_exterieur: optText,
  type_energie_chauffage: optText,
  type_installation_chauffage: optText,
  numero_immat_principal: optText,
  perimetre_bat_historique: optBool,
});
const COLUMNS = Object.keys(BuildingSchema.shape).join(",");

const TYPE = [
  [/residentiel collectif/, "apartment"],
  [/residentiel individuel/, "house"],
] as const;
const INSULATED = [
  [/non isol/, false],
  [/isol|\bit[eir]\b/, true],
] as const;

export function bdnb(): RealEstateFrProvider {
  return {
    id: ProviderId.Bdnb,
    costPerCall: 0,
    async building(addressId, call) {
      const links = await getRequired({ url: `${API}/rel_batiment_groupe_adresse?${new URLSearchParams({ cle_interop_adr: `eq.${addressId}`, select: "batiment_groupe_id,fiabilite" })}` }, LinksSchema, call, "BDNB");
      const [best] = [...links].sort((a, b) => (b.fiabilite ?? 0) - (a.fiabilite ?? 0));
      if (!best) return null;
      const rows = await getRequired({ url: `${API}/batiment_groupe_complet?${new URLSearchParams({ batiment_groupe_id: `eq.${best.batiment_groupe_id}`, select: COLUMNS })}` }, z.array(BuildingSchema), call, "BDNB");
      const r = rows[0];
      if (!r) return null;
      return {
        type: classify(r.usage_niveau_1_txt, TYPE),
        constructionYear: r.annee_construction,
        levels: r.nb_niveau,
        dwellings: r.nb_log,
        parcelIds: r.l_parcelle_id ?? [],
        wallInsulated: classify(r.type_isolation_mur_exterieur, INSULATED),
        heatingEnergy: classify(r.type_energie_chauffage, HEATING_ENERGY),
        heatingSystem: classify(r.type_installation_chauffage, HEATING_SYSTEM),
        condominiumId: r.numero_immat_principal,
        historicPerimeter: r.perimetre_bat_historique,
      };
    },
  };
}
