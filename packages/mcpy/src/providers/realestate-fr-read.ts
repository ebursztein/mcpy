/** Reading French registers: lenient fields, folded labels, upstream mojibake, the data.gouv table API. */

import { z } from "zod";
import { ErrorCode } from "../enums.js";
import { ProviderFailure } from "../errors.js";
import { getJson } from "./json-get.js";
import type { ProviderCall } from "./types.js";

/** A register's optional value: null, "" and a value of the wrong type are all "not stated". */
export const optNumber = z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? Number(v.replace(",", ".")) : v), z.number().finite().optional().catch(undefined));
export const optText = z.preprocess((v) => (typeof v === "string" ? v.trim() || undefined : typeof v === "number" ? String(v) : undefined), z.string().optional());
export const optBool = z.boolean().optional().catch(undefined);
export const optDay = z.preprocess((v) => (typeof v === "string" ? v.slice(0, 10) : undefined), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined));

/** Lowercase, no accents: how labels are matched. */
export const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

/** The first rule whose pattern the folded label matches. */
export function classify<T>(label: string | undefined, rules: readonly (readonly [RegExp, T])[]): T | undefined {
  if (!label) return undefined;
  const text = fold(label);
  return rules.find(([pattern]) => pattern.test(text))?.[1];
}

/** UTF-8 that was decoded as Latin-1 ("HÃ´tel") put back; other text is returned as it is. */
export function repairMojibake(text: string): string {
  if (!/[ÃÂ][\u0080-\u00BF]/.test(text) || [...text].some((c) => c.charCodeAt(0) > 255)) return text;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(text, (c) => c.charCodeAt(0)));
  } catch {
    return text;
  }
}

const TABLE_API = "https://tabular-api.data.gouv.fr/api/resources";

/** The API's own page limit. */
const PAGE_SIZE = 200;
/** Far more rows than any question here needs: a guard against a filter that stopped filtering. */
const MAX_PAGES = 5;

/** Every row of a data.gouv.fr table that passes `filters` (`column__operator`: value), page by page. A refused filter is a failure. */
export async function tableRows<S extends z.ZodType>(resource: string, filters: Record<string, string>, row: S, call: ProviderCall, source: string): Promise<z.infer<S>[]> {
  const schema = z.object({ data: z.array(row), meta: z.object({ total: z.number() }) });
  const rows: z.infer<S>[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = `${TABLE_API}/${resource}/data/?${new URLSearchParams({ ...filters, page: String(page), page_size: String(PAGE_SIZE) })}`;
    const body = await getRequired({ url }, schema, call, source);
    rows.push(...body.data);
    if (rows.length >= body.meta.total || body.data.length === 0) return rows;
  }
  throw new ProviderFailure(ErrorCode.TooLarge, `${source}: more than ${MAX_PAGES * PAGE_SIZE} rows match`);
}

/** getJson for a source whose every answer is a body: a 404 is a failure, not "unknown". */
export async function getRequired<S extends z.ZodType>(req: { url: string; maxBytes?: number; headers?: Record<string, string> }, schema: S, call: ProviderCall, source: string): Promise<z.infer<S>> {
  const body = await getJson({ headers: { accept: "application/json" }, ...req }, schema, call, source);
  if (body === undefined) throw new ProviderFailure(ErrorCode.BadResponse, `empty ${source} response`);
  return body;
}

export const HEATING_ENERGY = [
  [/gpl|butane|propane/, "lpg"],
  [/reseau de (chaleur|chauffage)|urbain/, "district_heating"],
  [/electri/, "electricity"],
  [/gaz/, "gas"],
  [/fioul|fuel/, "oil"],
  [/bois|granule|biomasse/, "wood"],
  [/charbon/, "coal"],
  [/./, "other"],
] as const;
export const HEATING_SYSTEM = [
  [/mixte/, "mixed"],
  [/collecti/, "collective"],
  [/individu/, "individual"],
] as const;
