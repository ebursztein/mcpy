/**
 * Spending limits. A caller with a SpendLimit can use free sources (cache,
 * direct fetch, free indexes) without limit; paid sources are skipped once
 * the limit says no. Costs are the providers' estimated `costPerCall`.
 */

/**
 * What a host (e.g. the server) plugs in to cap one caller's spending, in one
 * of two ways. A check is cheap and loose: concurrent operations can all pass
 * it before any has recorded what it spent. A taken limit counts each paid
 * attempt before it runs, so no amount of concurrency goes past it.
 */
export type SpendLimit = SpendCheck | SpendTake;

export interface SpendCheck {
  /** False once the caller has used up its allowance. Asked at most once per operation. */
  allows(): Promise<boolean>;
  /** Estimated USD one operation spent (failed attempts included). Called only when it is above 0. */
  record(usd: number): Promise<void>;
}

export interface SpendTake {
  /** Count `usd` now if it fits in what is left; false (and nothing counted) when it does not. */
  take(usd: number): Promise<boolean>;
}

/** One operation's view of the limit: asks before paid attempts, totals every one that ran. */
export class SpendMeter {
  private verdict?: Promise<boolean>;
  private total = 0;

  constructor(
    private readonly limit?: SpendLimit,
    /** A check that cannot answer fails open: it is a budget, not an access control. A taken limit fails closed. */
    private readonly onLimitError?: (err: unknown) => void,
    /** The operation's meter, when this one meters a part of it. */
    private readonly parent?: SpendMeter,
  ) {}

  /** Whether a paid attempt costing `usd` may run; when it may, it is counted. Free attempts never need to ask. */
  async pay(usd: number): Promise<boolean> {
    if (!(await (this.parent ? this.parent.pay(usd) : this.allowed(usd)))) return false;
    this.total += usd;
    return true;
  }

  private allowed(usd: number): Promise<boolean> {
    const { limit } = this;
    if (!limit) return Promise.resolve(true);
    const failed = (answer: boolean) => (err: unknown) => {
      this.onLimitError?.(err);
      return answer;
    };
    if ("take" in limit) return limit.take(usd).catch(failed(false));
    return (this.verdict ??= limit.allows().catch(failed(true)));
  }

  /** A meter for one part of the operation (e.g. one shopping site): what it pays is asked of, and counted in, this one too. */
  part(): SpendMeter {
    return new SpendMeter(undefined, undefined, this);
  }

  get spentUsd(): number {
    return this.total;
  }
}

/** Micro-dollars are enough for a caller, and keep float noise out of answers. */
export const roundUsd = (usd: number): number => Math.round(usd * 1e6) / 1e6;
