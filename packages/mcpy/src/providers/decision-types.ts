/**
 * Contract for decision models: given a state (text or records) and typed
 * questions about it, a probability for every allowed answer, and no text.
 * Any service can ask one through services/decide.ts.
 */

import { z } from "zod";
import { enumOf } from "../enums.js";
import type { ProviderCall } from "./types.js";

const questionType = enumOf({ YesNo: "yes_no", Choice: "choice", Score: "score" } as const);
export const QuestionType = questionType.values;
export const QuestionTypeSchema = questionType.schema;
export type QuestionType = z.infer<typeof QuestionTypeSchema>;

export const MAX_QUESTIONS = 64;

const ask = z.string().trim().min(1);
export const DecisionQuestionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal(QuestionType.YesNo), ask }),
  /** Option id -> what it means. */
  z.object({ type: z.literal(QuestionType.Choice), ask, options: z.record(z.string().min(1), z.string()).refine((o) => Object.keys(o).length >= 2 && Object.keys(o).length <= 255, "2 to 255 options") }),
  /** Level descriptions, lowest first. */
  z.object({ type: z.literal(QuestionType.Score), ask, levels: z.array(z.string()).min(2).max(10) }),
]);
export type DecisionQuestion = z.infer<typeof DecisionQuestionSchema>;

export const DecisionRequestSchema = z.object({
  /** What the questions are about. Sent to the model as is: leave out what it does not need. */
  state: z.json(),
  /** By question id; answers come back under the same ids. */
  questions: z
    .record(z.string().regex(/^[A-Za-z0-9_.-]{1,100}$/), DecisionQuestionSchema)
    .refine((q) => Object.keys(q).length >= 1 && Object.keys(q).length <= MAX_QUESTIONS, `1 to ${MAX_QUESTIONS} questions`),
});
export type DecisionRequest = z.infer<typeof DecisionRequestSchema>;

const probability = z.number().min(0).max(1);
const probabilities = z.record(z.string(), probability);
export const DecisionAnswerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal(QuestionType.YesNo), probability }),
  z.object({ type: z.literal(QuestionType.Choice), choice: z.string(), probabilities }),
  /** Probability-weighted level, from 0; can land between levels. */
  z.object({ type: z.literal(QuestionType.Score), score: z.number(), probabilities }),
]);
export type DecisionAnswer = z.infer<typeof DecisionAnswerSchema>;
export const DecisionsSchema = z.record(z.string(), DecisionAnswerSchema);
export type Decisions = z.infer<typeof DecisionsSchema>;

export interface DecisionProvider {
  readonly id: string;
  readonly costPerCall: number;
  readonly circuitBreaker?: boolean;
  /** Estimated USD of this request; default `costPerCall`. */
  costOf?(req: DecisionRequest): number;
  /** One answer per question, of the question's type; anything else is a failure. */
  decide(req: DecisionRequest, call: ProviderCall): Promise<Decisions>;
}
