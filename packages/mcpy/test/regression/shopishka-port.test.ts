/**
 * 2026-11-26, bugs found porting Shopishka's stores. Never delete these.
 *
 * - Poshmark ignores `page=2` and serves page 1 again, so Shopishka's next
 *   page repeated the first; Poshmark pages are max_id=N.
 * - The RealReal's lowest grade, "As Is", was read as no grade at all.
 * - Gilt's requests sent an Accept header, which only page sources that send
 *   custom headers may carry: the sources that get past DataDome were skipped.
 */

import { describe, expect, it } from "vitest";
import { gilt } from "../../src/sites/fashion/gilt.js";
import { gradeOf } from "../../src/sites/fashion/grades.js";
import { poshmark } from "../../src/sites/fashion/poshmark.js";
import { query } from "../shopping/site-harness.js";

describe("Shopishka port", () => {
  it("asks Poshmark for page 2 with max_id, never page=", () => {
    const url = poshmark.search(query({ page: 2 })).url;
    expect(url).toContain("&max_id=2");
    expect(url).not.toMatch(/[?&]page=/);
  });

  it("grades a RealReal 'As Is' item poor", () => {
    expect(gradeOf("As Is")).toBe("poor");
  });

  it("sends Gilt's requests without headers, so every page source may fetch them", () => {
    expect(gilt.search(query()).headers).toBeUndefined();
    expect(gilt.item!.request("https://www.gilt.com/p/x/?productContextId=1").headers).toBeUndefined();
  });
});
