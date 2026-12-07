/** DVF writes one row per (disposition, parcel, room block); a sale is all the rows of one deed. */

import { z } from "zod";
import { optNumber, optText } from "../realestate-fr-read.js";
import type { FoundSale } from "../realestate-fr-types.js";

const lots = Object.fromEntries([1, 2, 3, 4, 5].flatMap((i) => [[`lot${i}_numero`, optText], [`lot${i}_surface_carrez`, optNumber]])) as Record<`lot${1 | 2 | 3 | 4 | 5}_numero`, typeof optText> &
  Record<`lot${1 | 2 | 3 | 4 | 5}_surface_carrez`, typeof optNumber>;

export const DeedRowSchema = z.object({
  id_mutation: z.string().min(1),
  date_mutation: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
  numero_disposition: z.union([z.string(), z.number()]),
  nature_mutation: z.string(),
  valeur_fonciere: optNumber,
  adresse_numero: optText,
  adresse_suffixe: optText,
  adresse_nom_voie: optText,
  code_postal: optText,
  id_parcelle: z.string(),
  type_local: optText,
  surface_reelle_bati: optNumber,
  nombre_pieces_principales: optNumber,
  surface_terrain: optNumber,
  longitude: optNumber,
  latitude: optNumber,
  ...lots,
});
export type DeedRow = z.infer<typeof DeedRowSchema>;

const ARMS_LENGTH = /^(vente$|vente en l.?.?état futur|adjudication)/i;
/** A Carrez area this far from the built one measures something else (a part of the home, a cellar). */
const CARREZ_RATIO: readonly [number, number] = [0.6, 1.6];
const SLOTS = [1, 2, 3, 4, 5] as const;

const sum = (values: (number | undefined)[]) => values.reduce<number | undefined>((total, v) => (v === undefined ? total : (total ?? 0) + v), undefined);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The deed's price is repeated on every disposition; amounts are added only when they really differ. */
function priceOf(rows: DeedRow[]): number | undefined {
  const perDisposition = new Map(rows.map((r) => [String(r.numero_disposition), r.valeur_fonciere]));
  const values = [...perDisposition.values()].filter((v): v is number => v !== undefined);
  return new Set(values).size <= 1 ? values[0] : sum(values);
}

const addressOf = (r: DeedRow) => [`${r.adresse_numero ?? ""}${r.adresse_suffixe ?? ""}`, r.adresse_nom_voie, r.code_postal].filter(Boolean).join(" ");

function collapse(rows: DeedRow[]): FoundSale {
  const first = rows[0]!;
  const carrezByLot = new Map<string, number | undefined>();
  const seen = new Set<string>();
  const counted = { apartments: 0, houses: 0, commercial: 0 };
  const dwellings: DeedRow[] = [];
  const land = new Map<string, number>();
  for (const row of rows) {
    for (const i of SLOTS) {
      const lot = row[`lot${i}_numero`];
      if (lot) carrezByLot.set(lot, carrezByLot.get(lot) ?? row[`lot${i}_surface_carrez`]);
    }
    if (row.surface_terrain) land.set(`${row.id_parcelle}|${row.surface_terrain}`, row.surface_terrain);
    if (!row.type_local) continue;
    // A room block is repeated once per parcel and per kind of land: count it once.
    const block = [row.numero_disposition, row.type_local, row.surface_reelle_bati, row.nombre_pieces_principales, row.lot1_numero].join("|");
    if (seen.has(block)) continue;
    seen.add(block);
    if (row.type_local === "Appartement" || row.type_local === "Maison") {
      counted[row.type_local === "Maison" ? "houses" : "apartments"]++;
      dwellings.push(row);
    } else if (row.type_local !== "Dépendance") counted.commercial++;
  }
  const built = sum(dwellings.map((r) => r.surface_reelle_bati || undefined));
  const carrez = sum([...carrezByLot.values()]);
  const useCarrez = carrez !== undefined && (built === undefined || (carrez / built >= CARREZ_RATIO[0] && carrez / built <= CARREZ_RATIO[1]));
  const area = useCarrez ? carrez : built;
  return {
    id: first.id_mutation,
    date: first.date_mutation.slice(0, 10),
    armsLength: ARMS_LENGTH.test(first.nature_mutation),
    priceEur: priceOf(rows),
    address: addressOf(dwellings[0] ?? first),
    parcelId: (dwellings[0] ?? first).id_parcelle,
    lat: first.latitude,
    lon: first.longitude,
    ...counted,
    ...(area ? { areaM2: round2(area), areaBasis: useCarrez ? ("carrez" as const) : ("built" as const) } : {}),
    rooms: sum(dwellings.map((r) => r.nombre_pieces_principales || undefined)),
    ...(land.size ? { landM2: sum([...land.values()]) } : {}),
  };
}

/** One sale per deed, newest first; deeds that sell no home are left out. */
export function collapseDeeds(rows: DeedRow[]): FoundSale[] {
  const deeds = new Map<string, DeedRow[]>();
  for (const row of rows) deeds.set(row.id_mutation, [...(deeds.get(row.id_mutation) ?? []), row]);
  const sales = [...deeds.values()].map(collapse).filter((s) => s.apartments + s.houses > 0);
  return sales.sort((a, b) => b.date.localeCompare(a.date));
}
