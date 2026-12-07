import { describe, expect, it } from "vitest";
import { settleWithGrace } from "../../src/engine/fanout.js";

const after = <T>(ms: number, value: T) => new Promise<T>((r) => setTimeout(() => r(value), ms));
const failAfter = (ms: number) => new Promise<never>((_, reject) => setTimeout(() => reject(new Error("boom")), ms));

describe("settleWithGrace", () => {
  it("waits a grace period after the first answer, then leaves stragglers out", async () => {
    const t = Date.now();
    const out = await settleWithGrace([after(10, "fast"), after(40, "ok"), after(5_000, "slow")], 100);
    expect(Date.now() - t).toBeLessThan(1_000);
    expect(out).toEqual([{ status: "fulfilled", value: "fast" }, { status: "fulfilled", value: "ok" }, { status: "late" }]);
  });

  it("waits for everything when nothing succeeds", async () => {
    const out = await settleWithGrace([failAfter(10), failAfter(30)], 5);
    expect(out.map((o) => o.status)).toEqual(["rejected", "rejected"]);
  });

  it("handles no tasks", async () => {
    expect(await settleWithGrace([], 10)).toEqual([]);
  });
});
