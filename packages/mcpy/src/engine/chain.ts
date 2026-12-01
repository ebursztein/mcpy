import { AttemptOutcome, ErrorCode, LogLevel, SpanName, SpanStatus } from "../enums.js";
import { McpyError, ProviderFailure } from "../errors.js";
import { Attr } from "../telemetry/attributes.js";
import type { Telemetry } from "../telemetry/telemetry.js";
import type { SpanContext } from "../telemetry/types.js";
import type { CircuitBreaker } from "./breaker.js";
import type { SpendMeter } from "./meter.js";
import { quotaAlertFor, type QuotaAlert } from "./quota.js";

export interface AttemptRecord {
  provider: string;
  outcome: AttemptOutcome;
  /** Internal detail (may name the provider): telemetry only. */
  reason?: string;
  /** Safe to show callers: an ErrorCode or a quality verdict. */
  publicReason?: string;
  latencyMs: number;
}

export interface ChainResult<T> {
  value: T;
  provider: string;
  attempts: AttemptRecord[];
  costUsd: number;
  /** True when no provider did better than a thin page (not worth caching). */
  salvaged: boolean;
}

export interface ChainProvider {
  readonly id: string;
  readonly costPerCall: number;
  /**
   * Whether failures count toward this provider's circuit breaker. False for
   * providers whose failures are about the target, not their own health
   * (a direct fetch failing says the site is down, not that fetch is).
   */
  readonly circuitBreaker?: boolean;
  /** Attempt budget this provider needs when longer than the engine default (slow APIs). */
  readonly attemptTimeoutMs?: number;
}

export interface Judgement {
  outcome: AttemptOutcome;
  reason?: string;
  /** A thin but real result, returned if no provider does better. */
  salvageable?: boolean;
}

export interface ChainOptions<P extends ChainProvider, T> {
  providers: P[];
  /** Run one attempt; `signal` fires on the attempt timeout or the deadline. */
  attempt: (provider: P, signal: AbortSignal, timeoutMs: number, parent: SpanContext) => Promise<T>;
  judge: (value: T) => Judgement;
  /** Put on every attempt span when it starts, e.g. the target host. */
  attributes?: Record<string, string>;
  /** Facts about a value worth putting on the attempt span. */
  describe?: (value: T) => Record<string, number>;
  attemptTimeoutMs: number;
  deadlineAt: number;
  breaker: CircuitBreaker;
  telemetry: Telemetry;
  parent: SpanContext;
  /** Paid attempts are skipped once the caller's spending limit says no. */
  meter?: SpendMeter;
  /** Hears when a paid source refuses a call for account reasons (out of credits, quota used up). */
  onQuota?: (alert: QuotaAlert) => void;
  /** Estimated USD of one attempt at this request (default: the provider's flat `costPerCall`). */
  cost?: (provider: P) => number;
}

/** Why a paid provider was not tried (also the public reason). */
export const OVER_BUDGET = "spending limit reached";

/** Failures that say something about the request itself: no other provider can help. */
function definitive(err: unknown): McpyError | undefined {
  if (err instanceof McpyError) return err; // e.g. a redirect to a private address
  if (err instanceof ProviderFailure && err.code === ErrorCode.UnsupportedContent) {
    return new McpyError(ErrorCode.UnsupportedContent, "unsupported content type");
  }
  return undefined;
}

function reasonOf(err: unknown): { code: string; message: string } {
  if (err instanceof ProviderFailure) return { code: err.code, message: err.message };
  if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) return { code: ErrorCode.Timeout, message: "timed out" };
  return { code: ErrorCode.Internal, message: err instanceof Error ? err.message : String(err) };
}

/** Settle at the attempt timeout even if the provider ignores its signal. */
/**
 * No source answers in less: an attempt with no more time than this is not started (nor paid for).
 * Timers may also fire a millisecond before the clock reaches the deadline.
 */
const MIN_ATTEMPT_MS = 5;

function bounded<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new ProviderFailure(ErrorCode.Timeout, "attempt timed out"));
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/**
 * Try providers in order until one yields an acceptable result.
 * - Each attempt is bounded by min(attempt timeout, time left to the deadline).
 * - Providers with an open circuit are skipped, unless every provider is open.
 * - Ok or Final stops the chain; Escalate and errors move on; definitive
 *   errors (unsafe target, unsupported content) stop it without a fallback.
 * - Only thrown provider failures feed the circuit breaker: a blocked or
 *   JS-heavy target says nothing about the provider's health.
 * - Paid providers are skipped once the meter's spending limit says no;
 *   free ones still run. If that leaves no answer, the error says so.
 * - If nothing is Ok, the first salvageable result is returned.
 */
export async function runChain<P extends ChainProvider, T>(o: ChainOptions<P, T>): Promise<ChainResult<T>> {
  if (o.providers.length === 0) throw new McpyError(ErrorCode.NoProviders, "no providers are configured for this operation");

  const attempts: AttemptRecord[] = [];
  let costUsd = 0;
  let salvage: { value: T; provider: string } | undefined;
  const allOpen = o.providers.every((p) => o.breaker.isOpen(p.id));

  for (const provider of o.providers) {
    const remaining = o.deadlineAt - Date.now();
    if (remaining < MIN_ATTEMPT_MS) break;
    if (!allOpen && o.breaker.isOpen(provider.id)) {
      attempts.push({ provider: provider.id, outcome: AttemptOutcome.Skipped, reason: "circuit open", publicReason: "circuit open", latencyMs: 0 });
      continue;
    }

    const cost = o.cost?.(provider) ?? provider.costPerCall;
    if (cost > 0 && o.meter && !(await o.meter.pay(cost))) {
      attempts.push({ provider: provider.id, outcome: AttemptOutcome.Skipped, reason: OVER_BUDGET, publicReason: OVER_BUDGET, latencyMs: 0 });
      continue;
    }

    const timeoutMs = Math.min(Math.max(o.attemptTimeoutMs, provider.attemptTimeoutMs ?? 0), remaining);
    const started = Date.now();
    const span = o.telemetry.startSpan(SpanName.Attempt, { ...o.attributes, [Attr.Provider]: provider.id, [Attr.CostUsd]: cost }, o.parent);
    costUsd += cost;
    try {
      const signal = AbortSignal.timeout(timeoutMs);
      const value = await bounded(o.attempt(provider, signal, timeoutMs, span.context), signal);
      // The provider answered: it is healthy, whatever the page looks like.
      o.breaker.recordSuccess(provider.id);
      const verdict = o.judge(value);
      // Quality verdicts ("HTTP 403", "bot challenge detected") never name a provider.
      attempts.push({ provider: provider.id, outcome: verdict.outcome, reason: verdict.reason, publicReason: verdict.reason, latencyMs: Date.now() - started });
      span.setAttributes({ [Attr.Outcome]: verdict.outcome, ...(verdict.reason ? { [Attr.Reason]: verdict.reason } : {}), ...o.describe?.(value) });

      if (verdict.outcome === AttemptOutcome.Escalate) {
        if (verdict.salvageable && !salvage) salvage = { value, provider: provider.id };
        span.end(SpanStatus.Error, verdict.reason);
        continue;
      }
      span.end(SpanStatus.Ok);
      return { value, provider: provider.id, attempts, costUsd, salvaged: false };
    } catch (err) {
      const { code, message } = reasonOf(err);
      attempts.push({ provider: provider.id, outcome: AttemptOutcome.Error, reason: message, publicReason: code, latencyMs: Date.now() - started });
      span.recordError(err);
      span.setAttributes({ [Attr.Outcome]: AttemptOutcome.Error, [Attr.Reason]: `${code}: ${message}` });
      span.end(SpanStatus.Error, message);
      // Spans only leave the Worker when OTLP export is set up; logs always do.
      o.telemetry.log(LogLevel.Warn, "attempt failed", { [Attr.Provider]: provider.id, [Attr.Reason]: `${code}: ${message}`.slice(0, 500) }, span.context);
      const quota = quotaAlertFor(provider, err);
      if (quota) o.onQuota?.(quota);
      const stop = definitive(err);
      if (stop) throw stop;
      if (provider.circuitBreaker !== false) o.breaker.recordFailure(provider.id);
    }
  }

  if (salvage) return { value: salvage.value, provider: salvage.provider, attempts, costUsd, salvaged: true };

  // Callers see outcomes and error codes only; raw messages stay in telemetry.
  const summary = attempts.map((a) => `${a.outcome}${a.publicReason ? ` (${a.publicReason})` : ""}`);
  if (attempts.some((a) => a.publicReason === OVER_BUDGET)) {
    throw new McpyError(ErrorCode.BudgetExceeded, "spending limit reached: paid sources are paused for this client, and the free ones could not answer", summary);
  }
  const timedOut = o.deadlineAt - Date.now() < MIN_ATTEMPT_MS;
  throw new McpyError(
    timedOut ? ErrorCode.Timeout : ErrorCode.UpstreamFailed,
    timedOut ? "deadline exceeded before any source succeeded" : "every source failed for this request",
    summary,
  );
}
