/**
 * One yes/no question asked of each of many rows, by a decision model: is
 * this listing the product searched for, is this ad a whole home. Rows go in
 * batches, a few batches at once; each row's answer is the probability of
 * yes, or nothing when no model answered its batch. Any service may use it:
 * judging is extra, so a batch that fails leaves its rows unjudged.
 */

import { LogLevel } from "../enums.js";
import type { CallScope, Engine } from "../engine/engine.js";
import { QuestionType, type DecisionQuestion, type DecisionRequest } from "../providers/decision-types.js";
import { Attr } from "../telemetry/attributes.js";
import { decide } from "./decide.js";
import { pool } from "./pool.js";

/** Measured on listings (2026-11-30): at 20 a call, clef ranks worse (0.93 against 0.98 in its hardest category) and lets a wrong row in. */
const BATCH = 12;
const CONCURRENCY = 3;

/** A JSON value, as a decision model's state holds them. */
type Json = DecisionRequest["state"];

export interface YesNoEach<T> {
  /** Names the rows in the model's state, e.g. "listings". */
  label: string;
  /** What the model sees of one row: only what the question needs. */
  show(row: T): { [key: string]: Json };
  /** The question about the row the model knows as `id`. */
  ask(id: string): string;
  /** What every batch shares, e.g. the buyer's search. */
  context?: { [key: string]: Json };
}

export interface Judged {
  /** Probability of yes per row, two decimals; undefined where no model answered. */
  scores: (number | undefined)[];
  /** How many rows have a score. */
  scored: number;
}

/** Scores for one batch by position; empty when no model answered. */
async function judgeBatch<T>(engine: Engine, q: YesNoEach<T>, batch: readonly T[], scope: CallScope): Promise<(number | undefined)[]> {
  // L0, L1... for listings: the ids the shopping measurements were made with, and that its cached answers are keyed by.
  const ids = batch.map((_, i) => `${q.label.charAt(0).toUpperCase()}${i}`);
  const rows = Object.fromEntries(batch.map((row, i) => [ids[i]!, q.show(row)]));
  const questions: Record<string, DecisionQuestion> = Object.fromEntries(ids.map((id) => [id, { type: QuestionType.YesNo, ask: q.ask(id) }]));
  try {
    const { value } = await decide(engine, { state: { ...q.context, [q.label]: rows }, questions }, scope);
    return ids.map((id) => {
      const a = value[id];
      return a?.type === QuestionType.YesNo ? Math.round(a.probability * 100) / 100 : undefined;
    });
  } catch (err) {
    scope.telemetry.log(LogLevel.Warn, `${q.label} not scored`, { [Attr.Reason]: err instanceof Error ? err.message : String(err) }, scope.parent);
    return [];
  }
}

/** Each row's probability of yes; undefined when no decision model is configured. */
export async function judgeEach<T>(engine: Engine, rows: readonly T[], q: YesNoEach<T>, scope: CallScope): Promise<Judged | undefined> {
  if (!engine.decisionProviders.length) return undefined;
  const batches: T[][] = [];
  for (let i = 0; i < rows.length; i += BATCH) batches.push(rows.slice(i, i + BATCH));
  const scores = (await pool(batches, CONCURRENCY, async (batch) => {
    const got = await judgeBatch(engine, q, batch, scope);
    return batch.map((_, i) => got[i]);
  })).flat();
  return { scores, scored: scores.filter((s) => s !== undefined).length };
}
