/** Géoportail de l'urbanisme, through the IGN WFS: the plan's zone and the easements at a point. Keyless. */

import { z } from "zod";
import { PlanningKind, ZoneKind } from "../../schemas-realestate-fr.js";
import { classify, getRequired, optText, repairMojibake } from "../realestate-fr-read.js";
import type { Point, RealEstateFrProvider } from "../realestate-fr-types.js";
import { ProviderId, type ProviderCall } from "../types.js";

const API = "https://data.geopf.fr/wfs/ows";

const ZONE = [
  [/^u/, ZoneKind.Urban],
  [/^au/, ZoneKind.ToUrbanize],
  [/^a/, ZoneKind.Agricultural],
  [/^n/, ZoneKind.Natural],
  [/./, ZoneKind.Other],
] as const;
/** Easement categories (CNIG codes) that change what can be done with a home. */
const EASEMENT: Readonly<Record<string, PlanningKind>> = {
  ac1: PlanningKind.HistoricMonument,
  ac2: PlanningKind.ProtectedSite,
  ac4: PlanningKind.RemarkableHeritage,
  pm1: PlanningKind.NaturalRiskPlan,
  pm3: PlanningKind.TechnologicalRiskPlan,
  el7: PlanningKind.StreetAlignment,
};

const ZonesSchema = z.object({ features: z.array(z.object({ properties: z.object({ libelle: optText, libelong: optText, typezone: optText }) })) });
const EasementsSchema = z.object({ features: z.array(z.object({ properties: z.object({ suptype: optText, nomsuplitt: optText }) })) });

/** Properties only: the outlines of a heritage perimeter weigh megabytes. */
function layer<S extends z.ZodType>(type: string, properties: string, point: Point, schema: S, call: ProviderCall) {
  const params = new URLSearchParams({
    SERVICE: "WFS",
    VERSION: "2.0.0",
    REQUEST: "GetFeature",
    TYPENAMES: type,
    outputFormat: "application/json",
    PROPERTYNAME: properties,
    CQL_FILTER: `INTERSECTS(the_geom,SRID=4326;POINT(${point.lon} ${point.lat}))`,
  });
  return getRequired({ url: `${API}?${params}` }, schema, call, "GPU");
}

export function gpu(): RealEstateFrProvider {
  return {
    id: ProviderId.Gpu,
    costPerCall: 0,
    async planning(point, call) {
      const [zones, easements] = await Promise.all([
        layer("wfs_du:zone_urba", "libelle,libelong,typezone", point, ZonesSchema, call),
        layer("wfs_sup:assiette_sup_s", "suptype,nomsuplitt", point, EasementsSchema, call),
      ]);
      return {
        zones: zones.features.flatMap(({ properties: p }) => (p.libelle ? [{ code: p.libelle, label: p.libelong && repairMojibake(p.libelong), kind: classify(p.typezone, ZONE) ?? ZoneKind.Other }] : [])),
        constraints: easements.features.flatMap(({ properties: p }) => {
          const kind = p.suptype ? EASEMENT[p.suptype.toLowerCase()] : undefined;
          return kind ? [{ kind, name: p.nomsuplitt && repairMojibake(p.nomsuplitt) }] : [];
        }),
      };
    },
  };
}
