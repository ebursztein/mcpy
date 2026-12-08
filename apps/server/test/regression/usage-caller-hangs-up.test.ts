// 2026-12-03: deepmine's budget counter read $0.39 while its usage log summed $0.30. A caller that
// hangs up mid-call cancels its Worker request: the paid attempt was already counted against the
// budget, but the call's log row, written when the call ends, never was. Confirmed live: a fetch cut
// off after 1.5 s added $0.0005 to the counter and nothing to the log. Each logged call is now kept
// alive with waitUntil (the context's `defer`) until its row is written.
import { describe, expect, it } from "vitest";
import type { CallContext, Mcpy, SpendTake } from "mcpy";
import { recordingApi } from "../../src/usage/recorder.js";
import type { CallRow } from "../../src/usage/schema.js";

const COST = 0.0038;

/** An SDK whose fetch pays for one attempt, then answers when `finish` is called. */
function slowPaidSdk() {
  let finish = () => undefined as void;
  const answered = new Promise<void>((resolve) => (finish = resolve));
  const mcpy = {
    with: (ctx: CallContext) => ({
      fetch: async () => {
        await (ctx.spendLimit as SpendTake).take(COST);
        await answered;
        return { url: "https://example.com/", content: "", meta: { cache: "miss", attempts: 1, cost_usd: COST } };
      },
    }),
  } as unknown as Mcpy;
  return { mcpy, finish };
}

describe("a caller that hangs up mid-call", () => {
  it("still gets its paid call logged: the call is kept alive until its row is written", async () => {
    const { mcpy, finish } = slowPaidSdk();
    const kept: Promise<unknown>[] = [];
    const rows: CallRow[] = [];
    const budget: SpendTake = { take: async () => true };
    const api = recordingApi(mcpy, { client: "u-app", spendLimit: budget, defer: (work) => void kept.push(work) }, (r) => void rows.push(...r));

    // The caller sends the request and goes away: nothing awaits the answer.
    void api.fetch({ url: "https://example.com/" });
    // The runtime must be told about the call before it ends, or cancelling the request drops it.
    expect(kept).toHaveLength(1);

    finish();
    await Promise.all(kept);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.cost_usd).toBe(COST);
  });

  it("keeps a failed call alive too, without an unhandled rejection", async () => {
    const mcpy = { with: () => ({ fetch: async () => Promise.reject(new Error("boom")) }) } as unknown as Mcpy;
    const kept: Promise<unknown>[] = [];
    const rows: CallRow[] = [];
    const api = recordingApi(mcpy, { client: "u-app", defer: (work) => void kept.push(work) }, (r) => void rows.push(...r));
    await expect(api.fetch({ url: "https://example.com/" })).rejects.toThrow();
    await Promise.all(kept);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("error");
  });
});
