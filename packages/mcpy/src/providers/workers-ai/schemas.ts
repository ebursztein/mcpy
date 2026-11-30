/** Clef's answers, as its published output schema states them (2026-11). */
import { z } from "zod";

const p = z.number().min(0).max(1);
export const ClefAnswerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("noul"), noul: p }),
  z.object({ type: z.literal("choice"), choice: z.string(), probabilities: z.record(z.string(), p) }),
  z.object({ type: z.literal("score"), score: z.number(), probabilities: z.record(z.string(), p) }),
]);
export const ClefResponseSchema = z.object({ answers: z.record(z.string(), ClefAnswerSchema) });
export type ClefAnswer = z.infer<typeof ClefAnswerSchema>;
