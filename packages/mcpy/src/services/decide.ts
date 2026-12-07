/**
 * Ask a decision model typed questions. Any service may use it: models are
 * tried in order, each for a short time, the caller's spending limit applies,
 * and the same question about the same state is answered from the cache.
 * It throws when no model answered; a caller that can do without falls back.
 */

import { AttemptOutcome, ErrorCode } from "../enums.js";
import { McpyError } from "../errors.js";
import { cacheSpace, CacheName } from "../cache/spaces.js";
import { hashedId } from "../cache/shared.js";
import type { CallScope, Engine, Served } from "../engine/engine.js";
import { DecisionRequestSchema, DecisionsSchema, type DecisionRequest, type Decisions } from "../providers/decision-types.js";

export const DecisionSpace = cacheSpace(CacheName.Decision, DecisionsSchema);
/** The same question has the same answer: only a model change makes it stale. */
const DECISION_TTL_SECONDS = 7 * 86_400;

export async function decide(engine: Engine, request: DecisionRequest, scope: CallScope): Promise<Served<Decisions>> {
  const parsed = DecisionRequestSchema.safeParse(request);
  if (!parsed.success) throw new McpyError(ErrorCode.InvalidInput, "invalid decision request", parsed.error.issues.map((i) => i.message));
  const req = parsed.data;
  const providers = engine.decisionProviders;
  if (!providers.length) throw new McpyError(ErrorCode.NoProviders, "no decision model is configured");
  const attemptTimeoutMs = engine.limits.decisionTimeoutMs;
  return engine.cached(DecisionSpace, await hashedId([req.state, req.questions]), () => DECISION_TTL_SECONDS, DECISION_TTL_SECONDS, scope, () =>
    engine.chain(
      providers,
      (p, call) => p.decide(req, call),
      () => ({ outcome: AttemptOutcome.Ok }),
      Date.now() + attemptTimeoutMs * providers.length,
      scope,
      undefined,
      { attemptTimeoutMs, cost: (p) => p.costOf?.(req) ?? p.costPerCall },
    ),
  );
}

