/** How recorded prices moved here: the town's monthly medians, or the département's when the town sells too little. */

import type { FoundPriceMonth, FoundPriceSeries } from "../../../providers/realestate-fr-types.js";
import type { FrHomeType } from "../../../schemas-realestate-fr.js";

/** Months averaged into one level: a single month is mostly about which homes happened to sell. */
const WINDOW_MONTHS = 6;
/** Sales a window needs for its level to mean anything. */
const MIN_WINDOW_SALES = 40;

export interface Level {
  perM2: number;
  sales: number;
}

const ordinal = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
const monthName = (o: number) => `${Math.floor(o / 12)}-${String((o % 12) + 1).padStart(2, "0")}`;

export class PriceIndex {
  private readonly months: Map<number, { sales: number; medianPerM2: number }>;
  private readonly last: number;

  constructor(
    readonly area: string,
    series: readonly FoundPriceMonth[],
    type: FrHomeType,
  ) {
    this.months = new Map(series.flatMap((m) => (m[type] ? [[ordinal(m.month), m[type]] as const] : [])));
    this.last = Math.max(-1, ...this.months.keys());
  }

  /** Average of the medians of the window ending `ago` months before the last one, weighted by sales. */
  level(ago = 0): Level | undefined {
    return this.windowEnding(this.last - ago);
  }

  get latestMonth(): string | undefined {
    return this.last >= 0 ? monthName(this.last) : undefined;
  }

  get usable(): boolean {
    return this.level() !== undefined;
  }

  /** What to multiply a price of `day` by to bring it to the latest level; 1 when the index does not reach it. */
  factor(day: string): number {
    const latest = this.level();
    // The window is centred on the sale, but never reaches past the last month.
    const then = this.windowEnding(Math.min(this.last, ordinal(day) + WINDOW_MONTHS / 2 - 1));
    return latest && then ? latest.perM2 / then.perM2 : 1;
  }

  changePct(months: number): number | undefined {
    const now = this.level();
    const then = this.level(months);
    return now && then ? Math.round((now.perM2 / then.perM2 - 1) * 1_000) / 10 : undefined;
  }

  private windowEnding(end: number): Level | undefined {
    let sales = 0;
    let total = 0;
    for (let o = end - WINDOW_MONTHS + 1; o <= end; o++) {
      const m = this.months.get(o);
      if (!m) continue;
      sales += m.sales;
      total += m.sales * m.medianPerM2;
    }
    return sales >= MIN_WINDOW_SALES ? { perM2: Math.round(total / sales), sales } : undefined;
  }
}

/** The smallest area whose recent sales carry an index. */
export function pickIndex(series: readonly (FoundPriceSeries | undefined)[], type: FrHomeType): PriceIndex | undefined {
  return series.flatMap((s) => (s ? [new PriceIndex(s.area, s.months, type)] : [])).find((i) => i.usable);
}
