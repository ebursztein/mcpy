/** Registre national des copropriétés (ANAH), read daily through data.gouv.fr: a condominium's lots and manager. */

import { z } from "zod";
import { classify, optDay, optNumber, optText, tableRows } from "../realestate-fr-read.js";
import type { RealEstateFrProvider } from "../realestate-fr-types.js";
import { ProviderId } from "../types.js";

/** Always the latest file. */
const RESOURCE = "3ea8e2c3-0038-464a-b17e-cd5c91f65ce2";

const RowSchema = z.object({
  raison_sociale_representant_legal: optText,
  mandat_en_cours: optText,
  date_fin_dernier_mandat: optDay,
  date_derniere_maj: optDay,
  nombre_total_lots: optNumber,
  nombre_lots_habitation: optNumber,
});
const MANDATE = [
  [/pas de mandat|aucun|sans mandat|expir|echu|termin/, false],
  [/en cours/, true],
] as const;

export function rnic(): RealEstateFrProvider {
  return {
    id: ProviderId.Rnic,
    costPerCall: 0,
    async condominium(id, call) {
      const [r] = await tableRows(RESOURCE, { numero_immatriculation__exact: id }, RowSchema, call, "RNIC");
      if (!r) return null;
      const manager = r.raison_sociale_representant_legal;
      return {
        lots: r.nombre_total_lots,
        dwellingLots: r.nombre_lots_habitation,
        manager: manager && !/^non (connu|renseigne)/i.test(manager) ? manager : undefined,
        mandateActive: classify(r.mandat_en_cours, MANDATE),
        mandateEnds: r.date_fin_dernier_mandat,
        updated: r.date_derniere_maj,
      };
    },
  };
}
