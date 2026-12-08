/**
 * 2026-11-26: the card parts moved from shopping_search to shopping_cards.
 * zod strips unknown keys, so an old caller's game would have been dropped and
 * a card site searched in its default game. Never delete these.
 */

import { describe, expect, it } from "vitest";
import { testMcpy } from "../helpers.js";

describe("card parts sent to shopping_search", () => {
  // max_products was here too; it is now retired (accepted and ignored), see retired-parameters.test.ts.
  it.each([{ game: "mtg" }, { card_condition: "near_mint" }, { language: ["ja"] }])("fails on %o instead of dropping it", async (part) => {
    const { mcpy } = testMcpy({ pages: [] });
    const err = await mcpy.shopping({ marketplaces: ["cardmarket"], query: "black lotus", ...part } as never).catch((e: Error) => e);
    expect(err).toMatchObject({ code: "invalid_input" });
    expect(JSON.stringify((err as { details?: string[] }).details)).toMatch(/shopping_cards/);
  });
});
