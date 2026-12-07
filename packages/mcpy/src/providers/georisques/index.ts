/** Géorisques (the state's risk portal): the hazards at a point and in its town, and the flood scenario mapped there. Keyless. */

import { z } from "zod";
import { Hazard, RiskLevel } from "../../schemas-realestate.js";
import { classify, getRequired, optText } from "../realestate-fr-read.js";
import type { FoundRisk, RealEstateFrProvider } from "../realestate-fr-types.js";
import { ProviderId } from "../types.js";

const API = "https://georisques.gouv.fr/api/v1";

const HAZARDS: Readonly<Record<string, Hazard>> = {
  inondation: Hazard.Flood,
  remonteeNappe: Hazard.Groundwater,
  risqueCotier: Hazard.CoastalFlood,
  reculTraitCote: Hazard.CoastalErosion,
  seisme: Hazard.Earthquake,
  mouvementTerrain: Hazard.GroundMovement,
  retraitGonflementArgile: Hazard.ClayShrink,
  avalanche: Hazard.Avalanche,
  feuForet: Hazard.Wildfire,
  eruptionVolcanique: Hazard.Volcano,
  cyclone: Hazard.Wind,
  radon: Hazard.Radon,
  icpe: Hazard.Industrial,
  nucleaire: Hazard.Nuclear,
  canalisationsMatieresDangereuses: Hazard.HazardousPipeline,
  pollutionSols: Hazard.SoilPollution,
  ruptureBarrage: Hazard.DamFailure,
  risqueMinier: Hazard.Mining,
};

/** "Risque Existant - faible", "Risque non Concerne", "Risque non Connu"... */
const LEVEL = [
  [/non concerne/, RiskLevel.None],
  [/non connu/, RiskLevel.Unknown],
  [/faible/, RiskLevel.Low],
  [/modere|moyen/, RiskLevel.Medium],
  [/important|fort|eleve/, RiskLevel.High],
  [/existant|concerne/, RiskLevel.Present],
  [/./, RiskLevel.Unknown],
] as const;
const RANK: Readonly<Record<string, number>> = { [RiskLevel.Low]: 1, [RiskLevel.Medium]: 2, [RiskLevel.High]: 3 };

const EntrySchema = z.object({ present: z.boolean().nullish(), libelleStatutCommune: optText, libelleStatutAdresse: optText });
const GroupSchema = z.record(z.string(), EntrySchema);
const ReportSchema = z.object({ risquesNaturels: GroupSchema, risquesTechnologiques: GroupSchema });
const FloodSchema = z.object({ data: z.array(z.object({ scenario: z.object({ libelle: optText }).nullish(), cours_deau: optText })) });

export function georisques(): RealEstateFrProvider {
  return {
    id: ProviderId.Georisques,
    costPerCall: 0,
    // The report is assembled on demand: 1.7 s in Paris, more in towns with many sites.
    attemptTimeoutMs: 30_000,
    async risks(point, call) {
      const latlon = `${point.lon},${point.lat}`;
      const [report, flood] = await Promise.all([
        getRequired({ url: `${API}/resultats_rapport_risque?latlon=${latlon}` }, ReportSchema, call, "Géorisques"),
        // Only adds the scenario to the flood entry: the report stands without it.
        getRequired({ url: `${API}/tri_zonage?latlon=${latlon}` }, FloodSchema, call, "Géorisques").catch(() => undefined),
      ]);
      const risks = Object.entries({ ...report.risquesNaturels, ...report.risquesTechnologiques }).flatMap(([key, e]): FoundRisk[] => {
        const hazard = HAZARDS[key];
        if (!hazard) return [];
        if (!e.present) return [{ hazard, address: RiskLevel.None, town: RiskLevel.None }];
        return [{ hazard, address: classify(e.libelleStatutAdresse, LEVEL) ?? RiskLevel.Unknown, town: classify(e.libelleStatutCommune, LEVEL) ?? RiskLevel.Unknown }];
      });
      const scenarios = (flood?.data ?? []).flatMap((d) => {
        const level = classify(d.scenario?.libelle, LEVEL);
        return level && RANK[level] ? [{ level, water: d.cours_deau }] : [];
      });
      const worst = scenarios.sort((a, b) => RANK[b.level]! - RANK[a.level]!)[0];
      // How likely the mapped flood is says nothing of how bad it would be: it is a detail, not the level.
      return risks.map((r) =>
        r.hazard === Hazard.Flood && worst ? { ...r, detail: `mapped flood zone, ${worst.level} probability${worst.water ? ` (${worst.water.toLowerCase()})` : ""}` } : r,
      );
    },
  };
}
