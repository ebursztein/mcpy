/** The French real estate network as recorded on 2026-11-29 for 13 rue de l'Arsenal, Paris 4e. */

import { McpyError } from "mcpy";
import { ademe, ban, bdnb, bienici, cadastre, carteLoyers, dvf, georisques, gpu, rentCapsFr, rnic, type DecisionProvider, type PageProvider } from "mcpy/providers";
import { fixture, responseAt, stubFetch, testMcpy } from "./helpers.js";

const F = (name: string) => fixture(`realestate-fr/${name}`);
const EMPTY_TABLE = JSON.stringify({ data: [], meta: { total: 0 } });

/** What answers each URL: the first pattern that matches. */
const ROUTES: readonly (readonly [RegExp, (url: string) => string])[] = [
  [/geocodage/, () => F("ban.json")],
  [/cadastre\/parcelle/, () => F("parcel.json")],
  [/cadastre\/feuille/, () => F("feuille.json")],
  [/rel_batiment_groupe_adresse/, () => F("bdnb-rel.json")],
  [/batiment_groupe_complet/, () => F("bdnb-building.json")],
  [/3ea8e2c3/, () => F("rnic.json")],
  [/data\.ademe\.fr/, () => F("ademe.json")],
  [/mutations\/75104\/000AR/, () => F("dvf-section.json")],
  [/mutations\//, () => JSON.stringify({ data: [] })],
  [/commune\/75104/, () => F("dvf-commune-75104.json")],
  [/departement\/75/, () => F("dvf-departement-75.json")],
  [/resultats_rapport_risque/, () => F("georisques-report.json")],
  [/tri_zonage/, () => F("georisques-tri.json")],
  [/zone_urba/, () => F("gpu-zone.json")],
  [/assiette_sup_s/, () => F("gpu-sup.json")],
  [/55b34088|14a1fe11|5e3b28a4|129f764d/, () => F("rent-map.json")],
  [/da44ea17/, () => F("rent-cap-commune.json")],
  [/zonages\.geojson/, () => F("rent-zones.json")],
  [/aa1212cb/, () => F("rent-cap-rows.json")],
  [/suggest\.json/, () => F("bienici-suggest.json")],
  [/realEstateAds\.json.*%22rent%22/, () => F("bienici-rent.json")],
  [/realEstateAds\.json/, () => F("bienici-buy.json")],
];

export type Override = readonly [RegExp, string | number];
export const ADDRESS = "13 rue de l'Arsenal 75004 Paris";

/** The SDK on that network; an override answers a URL with a body, or fails it with a status. */
export function frSdk(overrides: readonly Override[] = [], pages: PageProvider[] = [], decisions: DecisionProvider[] = []) {
  const { fetch, calls } = stubFetch((url) => {
    const found = overrides.find(([re]) => re.test(url));
    if (found) return typeof found[1] === "number" ? responseAt(url, "", { status: found[1] }) : responseAt(url, found[1], { headers: { "content-type": "application/json" } });
    const route = ROUTES.find(([re]) => re.test(url));
    if (!route) throw new Error(`no recorded answer for ${url}`);
    return responseAt(url, route[1](url), { headers: { "content-type": "application/json" } });
  });
  const realEstateFr = [ban(), cadastre(), bdnb(), rnic(), ademe(), dvf(), georisques(), gpu(), carteLoyers(), rentCapsFr(), bienici()];
  return { ...testMcpy({ fetch, realEstateFr, pages, decisions, retry: { retries: 0, baseDelayMs: 1, maxDelayMs: 1 } }), calls };
}

export { EMPTY_TABLE };
export const codeOf = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => (e instanceof McpyError ? `${e.code}: ${[e.message, ...(e.details ?? [])].join("; ")}` : String(e)));
