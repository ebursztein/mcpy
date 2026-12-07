/**
 * Cloudflare's Clef decision models on Workers AI. The host supplies `run`
 * (a Worker's `env.AI.run`), so the SDK needs no token and no binding types.
 *
 * Chosen on 136 live listings in six categories (2026-11-30): clef let in 0
 * of 32 wrong ones, clef-flash 5 to 8. clef-flash is faster (0.25 s against
 * about 1 s, with tails to 11 s), so it stands in when clef is slow or busy.
 */

import { ErrorCode } from "../../enums.js";
import { ProviderFailure } from "../../errors.js";
import { QuestionType, type DecisionAnswer, type DecisionProvider, type DecisionQuestion, type DecisionRequest } from "../decision-types.js";
import { ProviderId } from "../types.js";
import { ClefResponseSchema, type ClefAnswer } from "./schemas.js";

export const WorkersAiModel = { Clef: ProviderId.Clef, ClefFlash: ProviderId.ClefFlash } as const;
export type WorkersAiModel = (typeof WorkersAiModel)[keyof typeof WorkersAiModel];

const MODELS: Record<WorkersAiModel, { name: string; usdPerMillionTokens: number }> = {
  [WorkersAiModel.Clef]: { name: "clef", usdPerMillionTokens: 0.24 },
  [WorkersAiModel.ClefFlash]: { name: "clef-flash", usdPerMillionTokens: 0.038 },
};

/** About four ASCII characters a token, and one for anything else (Japanese titles). */
function estimateTokens(text: string): number {
  const ascii = text.replace(/[^\x00-\x7f]/g, "").length;
  return Math.ceil(ascii / 4) + (text.length - ascii);
}

function question(q: DecisionQuestion): Record<string, unknown> {
  if (q.type === QuestionType.YesNo) return { type: "noul", instructions: q.ask };
  if (q.type === QuestionType.Choice) return { type: "choice", instructions: q.ask, criteria: q.options };
  return { type: "score", instructions: q.ask, criteria: q.levels };
}

/** The answer in mcpy's terms, or undefined when it does not answer this question. */
function answer(q: DecisionQuestion, a: ClefAnswer | undefined): DecisionAnswer | undefined {
  if (q.type === QuestionType.YesNo) return a?.type === "noul" ? { type: q.type, probability: a.noul } : undefined;
  if (q.type === QuestionType.Choice) return a?.type === "choice" && Object.hasOwn(q.options, a.choice) ? { type: q.type, choice: a.choice, probabilities: a.probabilities } : undefined;
  return a?.type === "score" ? { type: q.type, score: a.score, probabilities: a.probabilities } : undefined;
}

const payload = (req: DecisionRequest) => ({ state: req.state, questions: Object.fromEntries(Object.entries(req.questions).map(([id, q]) => [id, question(q)])) });

export interface WorkersAiDecisionOptions {
  model: WorkersAiModel;
  /** Runs a Workers AI model: `(model, inputs) => env.AI.run(model, inputs)`. */
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

export function workersAiDecisions(options: WorkersAiDecisionOptions): DecisionProvider {
  const { name, usdPerMillionTokens } = MODELS[options.model];
  const costOf = (req: DecisionRequest) => (estimateTokens(JSON.stringify(payload(req))) * usdPerMillionTokens) / 1e6;
  return {
    id: options.model,
    // A typical call: 12 listings, about 2,400 tokens.
    costPerCall: (2_400 * usdPerMillionTokens) / 1e6,
    costOf,
    async decide(req) {
      const parsed = ClefResponseSchema.safeParse(await options.run(`@cf/cloudflare/${name}`, { model: name, ...payload(req) }));
      if (!parsed.success) throw new ProviderFailure(ErrorCode.BadResponse, "the model's answer does not match its schema");
      const out: Record<string, DecisionAnswer> = {};
      for (const [id, q] of Object.entries(req.questions)) {
        const a = answer(q, parsed.data.answers[id]);
        if (!a) throw new ProviderFailure(ErrorCode.BadResponse, "the model left a question unanswered");
        out[id] = a;
      }
      return out;
    },
  };
}
