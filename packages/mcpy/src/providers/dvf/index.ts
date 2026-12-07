/**
 * DVF (every recorded sale since mid-2021, except Alsace-Moselle and Mayotte)
 * through the API behind explore.data.gouv.fr: a cadastral section's deeds, and
 * the monthly medians of a town or a département. Keyless. A dense section is
 * several megabytes (Nice KT: 5.7 MB, 2026-11-29).
 */

import { z } from "zod";
import { getRows } from "../json-rows.js";
import { getRequired, optNumber, optText } from "../realestate-fr-read.js";
import type { FoundPriceMonth, RealEstateFrProvider } from "../realestate-fr-types.js";
import { ProviderId } from "../types.js";
import { collapseDeeds, DeedRowSchema } from "./deeds.js";

const API = "https://dvf-api.data.gouv.fr";
const MAX_BYTES = 20_000_000;

/** Its terse keys: d month, a/m apartment and house sales, m_a/m_m their median €/m², n name. */
const SeriesSchema = z.object({ data: z.array(z.object({ d: z.string().regex(/^\d{4}-\d{2}$/), n: optText, a: optNumber, m_a: optNumber, m: optNumber, m_m: optNumber })) });

const monthOf = (sales: number | undefined, median: number | undefined) => (sales && median ? { sales, medianPerM2: median } : undefined);

export function dvf(): RealEstateFrProvider {
  return {
    id: ProviderId.Dvf,
    costPerCall: 0,
    async sales(section, call) {
      // A malformed row is dropped on its own, never the section.
      return collapseDeeds(await getRows(`${API}/mutations/${section.citycode}/${section.code}`, MAX_BYTES, (row) => DeedRowSchema.safeParse(row).data, call, "DVF"));
    },
    async prices(area, call) {
      const { data } = await getRequired({ url: `${API}/${area.level}/${area.code}` }, SeriesSchema, call, "DVF");
      const months = data.map((p): FoundPriceMonth => ({ month: p.d, apartment: monthOf(p.a, p.m_a), house: monthOf(p.m, p.m_m) }));
      return { area: data[0]?.n ?? area.code, months: months.sort((a, b) => a.month.localeCompare(b.month)) };
    },
  };
}
