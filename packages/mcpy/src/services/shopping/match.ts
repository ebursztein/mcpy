/**
 * How well each listing is the product the caller searched for, by a decision
 * model: a cover is not the console it fits, and Collectors' Edition is not
 * Alpha. It judges what the seller states, never whether an item is genuine.
 * Scoring is extra: when it fails, the rows are returned without it.
 */

import { LogLevel } from "../../enums.js";
import type { CallScope, Engine } from "../../engine/engine.js";
import { QuestionType, type DecisionQuestion } from "../../providers/decision-types.js";
import { Attr } from "../../telemetry/attributes.js";
import { decide } from "../decide.js";
import { pool } from "../pool.js";
import { MatchStatus, ShoppingSort, type Listing, type ShoppingSearchQuery } from "./schema.js";

/** Measured: at 20 a call clef ranks worse (0.93 against 0.98 in its hardest category) and lets a wrong row in. */
const BATCH = 12;
const CONCURRENCY = 3;

/** The two questions measured on live listings (2026-11-30): the caller's own words miss less. */
function ask(id: string, input: ShoppingSearchQuery): string {
  if (input.wanted) return `Is listing ${id} ${input.wanted}?`;
  return `A buyer searched for "${input.query}". Is listing ${id} exactly that product itself, the same model and edition, one complete item? Answer no for an accessory, part, case or cover, another model or edition, a lot or bundle of several, a replica, or a broken item.`;
}

/** Scores for one batch by listing position; empty when no model answered. */
async function scoreBatch(engine: Engine, input: ShoppingSearchQuery, batch: Listing[], scope: CallScope): Promise<(number | undefined)[]> {
  const ids = batch.map((_, i) => `L${i}`);
  const listings = Object.fromEntries(batch.map((l, i) => [ids[i]!, { title: l.title, ...(l.price ? { price: l.price } : {}), ...(l.condition ? { condition: l.condition } : {}) }]));
  const questions: Record<string, DecisionQuestion> = Object.fromEntries(ids.map((id) => [id, { type: QuestionType.YesNo, ask: ask(id, input) }]));
  try {
    const { value } = await decide(engine, { state: { buyer_search: input.query, listings }, questions }, scope);
    return ids.map((id) => {
      const a = value[id];
      return a?.type === QuestionType.YesNo ? Math.round(a.probability * 100) / 100 : undefined;
    });
  } catch (err) {
    scope.telemetry.log(LogLevel.Warn, "listings not scored", { [Attr.Reason]: err instanceof Error ? err.message : String(err) }, scope.parent);
    return [];
  }
}

export interface Matched {
  rows: Listing[];
  status?: MatchStatus;
}

/** The rows with their scores: best first under sort=relevance, without those under min_match when the caller set one. */
export async function matchListings(engine: Engine, input: ShoppingSearchQuery, rows: Listing[], scope: CallScope): Promise<Matched> {
  const asked = input.wanted !== undefined || input.min_match !== undefined;
  if (!engine.decisionProviders.length) return { rows, ...(asked ? { status: MatchStatus.Unscored } : {}) };
  if (!rows.length) return { rows };
  const batches: Listing[][] = [];
  for (let i = 0; i < rows.length; i += BATCH) batches.push(rows.slice(i, i + BATCH));
  const scores = (await pool(batches, CONCURRENCY, async (batch) => {
    const got = await scoreBatch(engine, input, batch, scope);
    return batch.map((_, i) => got[i]);
  })).flat();
  const scored = scores.filter((s) => s !== undefined).length;
  const status = scored === rows.length ? MatchStatus.Scored : scored ? MatchStatus.Partial : MatchStatus.Unscored;
  let out = rows.map((l, i) => (scores[i] === undefined ? l : { ...l, match: scores[i] }));
  // A row without a score was not judged: it is kept.
  const min = input.min_match;
  if (min !== undefined) out = out.filter((l) => l.match === undefined || l.match >= min);
  if (input.sort === ShoppingSort.Relevance && status === MatchStatus.Scored) out.sort((a, b) => b.match! - a.match!);
  return { rows: out, status };
}
