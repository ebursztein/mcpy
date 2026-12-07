/** The housing ministry's "carte des loyers": a town's asking rent per m², charges included, unfurnished. Through data.gouv.fr. */

import { z } from "zod";
import { optNumber, tableRows } from "../realestate-fr-read.js";
import type { RealEstateFrProvider, RentSegment } from "../realestate-fr-types.js";
import { ProviderId } from "../types.js";

/** The 2025 edition (published December 2025): one table per kind of home. */
const YEAR = 2025;
const TABLES: Readonly<Record<RentSegment, string>> = {
  apartment: "55b34088-0964-415f-9df7-d87dd98a09be",
  apartment_1_2: "14a1fe11-b2d1-49b3-9f6b-83d12df9482c",
  apartment_3_plus: "5e3b28a4-cf56-43a3-ae79-43cceeb27f8c",
  house: "129f764d-b613-44e4-952c-5ff50a8c9b73",
};
const RowSchema = z.object({ loypredm2: optNumber, "lwr.IPm2": optNumber, "upr.IPm2": optNumber, nbobs_com: optNumber });

export function carteLoyers(): RealEstateFrProvider {
  return {
    id: ProviderId.CarteLoyers,
    costPerCall: 0,
    async rentIndicator(citycode, segment, call) {
      const [r] = await tableRows(TABLES[segment], { INSEE_C__exact: citycode }, RowSchema, call, "carte des loyers");
      if (!r?.loypredm2 || !r["lwr.IPm2"] || !r["upr.IPm2"]) return null;
      return { year: YEAR, perM2: r.loypredm2, low: r["lwr.IPm2"], high: r["upr.IPm2"], observations: Math.round(r.nbobs_com ?? 0) };
    },
  };
}
