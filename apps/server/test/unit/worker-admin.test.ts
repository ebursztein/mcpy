/** The operator's routes: who may see them, and what the provider listing says. */

import { ErrorBodySchema, ErrorCode } from "mcpy";
import { ProviderId } from "mcpy/providers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SkipReason } from "../../src/providers.js";
import { AdminRoute } from "../../src/rest.js";
import { ADMIN_KEY, call, stubNetwork } from "./harness.js";

beforeEach(() => {
  stubNetwork();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const errorOf = async (response: Response) => ErrorBodySchema.parse(await response.json()).error;

describe("admin", () => {
  it("refuses user clients with a forbidden error", async () => {
    const response = await call(AdminRoute.Providers);
    expect(response.status).toBe(403);
    expect((await errorOf(response)).code).toBe(ErrorCode.Forbidden);
  });

  it("lists enabled and skipped providers for admin clients", async () => {
    const response = await call(AdminRoute.Providers, { key: ADMIN_KEY });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      pages: [ProviderId.Direct],
      search: [],
      papers: [ProviderId.OpenAlex, ProviderId.Arxiv, ProviderId.PubMed],
      listings: [],
      crypto: [ProviderId.CoinMetrics, ProviderId.Kaspa, ProviderId.Dash, ProviderId.Mempool, ProviderId.CoinGecko, ProviderId.MiningPoolStats],
      stocks: [ProviderId.Yahoo, ProviderId.Nasdaq, ProviderId.Edgar],
      realEstateFr: [ProviderId.Ban, ProviderId.Cadastre, ProviderId.Bdnb, ProviderId.Rnic, ProviderId.Ademe, ProviderId.Dvf, ProviderId.Georisques, ProviderId.Gpu, ProviderId.CarteLoyers, ProviderId.RentCapsFr, ProviderId.Bienici],
      decisions: [],
      skipped: {
        pages: [],
        search: [{ id: ProviderId.Firecrawl, reason: SkipReason.MissingCredentials }],
        papers: [{ id: ProviderId.SemanticScholar, reason: SkipReason.MissingCredentials }],
        listings: [{ id: ProviderId.Serpent, reason: SkipReason.MissingCredentials }],
        crypto: [],
        stocks: [{ id: ProviderId.AlphaVantage, reason: SkipReason.MissingCredentials }],
        realEstateFr: [],
        decisions: [{ id: ProviderId.Clef, reason: SkipReason.MissingCredentials }, { id: ProviderId.ClefFlash, reason: SkipReason.MissingCredentials }],
      },
    });
  });
});
