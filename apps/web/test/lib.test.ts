/** What the charts are drawn from: every tool has a family, every hour or day a bar, every axis round steps. */

import { OperationSchema } from "mcpy";
import { describe, expect, it } from "vitest";
import { usdAxis } from "../src/lib/format.js";
import { niceMax } from "../src/lib/scale.js";
import { timeline } from "../src/lib/series.js";
import { familyOf, inStackOrder, OPERATIONS } from "../src/lib/tools.js";

describe("tools", () => {
  it("has a family for every operation the server logs, so none is an unnamed gray", () => {
    expect([...OPERATIONS].sort()).toEqual([...OperationSchema.options].sort());
    expect(OperationSchema.options.filter((o) => familyOf(o) === "other")).toEqual([]);
  });

  it("stacks tools in one order whatever order they arrive in, unknown ones last", () => {
    expect(inStackOrder(["stock_quote", "new_tool", "search", "fetch", "fetch"])).toEqual(["fetch", "search", "stock_quote", "new_tool"]);
  });
});

describe("timeline", () => {
  const now = Date.parse("2026-11-30T02:15:00Z");
  it("has every hour of today so far", () => {
    expect(timeline("2026-11-30T00:00:00.000Z", 1, now)).toEqual({ bars: ["2026-11-30T00:00:00Z", "2026-11-30T01:00:00Z", "2026-11-30T02:00:00Z"], labels: ["00:00", "01:00", "02:00"] });
  });
  it("has every day of the period, across a month's end", () => {
    expect(timeline("2026-10-31T00:00:00.000Z", 3, now).labels).toEqual(["Oct 31", "Nov 1", "Nov 2"]);
  });
});

describe("axes", () => {
  it("end just past the data, on a step that divides by four", () => {
    expect([0, 0.056, 1, 37, 55, 101].map(niceMax)).toEqual([1, 0.06, 1, 40, 60, 120]);
  });
  it("write dollars with the cents, and more only when a step needs it", () => {
    expect([0, 0.015, 0.0075, 2.5].map(usdAxis)).toEqual(["$0.00", "$0.015", "$0.0075", "$2.50"]);
  });
});
