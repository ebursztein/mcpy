/**
 * 2026-11-27, merging fetch_batch into strict inputs: the batch's input was a
 * plain z.object, so an unknown top-level parameter would have been dropped
 * silently, unlike every other tool's. Its requests are fetch inputs and stay
 * as strict as fetch's. Never delete these.
 */

import { describe, expect, it } from "vitest";
import { ErrorCode, FetchBatchInputSchema, UNSUPPORTED_PARAMETER } from "mcpy";
import { testMcpy } from "../helpers.js";

describe("fetch_batch input", () => {
  it("refuses an unknown top-level parameter by name", async () => {
    const { mcpy } = testMcpy({ pages: [] });
    const err = await mcpy.fetchBatch({ requests: [{ url: "https://example.com" }], parallel: 8 } as never).catch((e: Error) => e);
    expect(err).toMatchObject({ code: ErrorCode.InvalidInput });
    expect(JSON.stringify(err)).toMatch(/parallel: unsupported parameter/);
  });

  it("refuses a request with a parameter fetch does not take, and takes its id", () => {
    const bad = FetchBatchInputSchema.safeParse({ requests: [{ url: "https://example.com", colour: "red" }] });
    expect(bad.success).toBe(false);
    expect(JSON.stringify(bad.error?.issues)).toContain(`colour: ${UNSUPPORTED_PARAMETER}`);
    expect(FetchBatchInputSchema.safeParse({ requests: [{ url: "https://example.com", id: "a" }] }).success).toBe(true);
  });
});

describe("an unknown parameter inside a request", () => {
  // Review 2026-11-27: the detail named the key but not which request held it.
  it("is named with its request's position", async () => {
    const { mcpy } = testMcpy({ pages: [] });
    const err = (await mcpy.fetchBatch({ requests: [{ url: "https://example.com" }, { url: "https://example.org", colour: "red" }] } as never).catch((e: Error) => e)) as { details?: string[]; message?: string };
    expect(err.details).toEqual([`requests.1.colour: ${UNSUPPORTED_PARAMETER}`]);
    expect(err.message).toBe(UNSUPPORTED_PARAMETER);
  });
});
