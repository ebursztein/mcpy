/** The real estate route over REST: GET carries decimals and negative longitudes; calls are logged by their address. */

import { ErrorBodySchema, ErrorCode, RestRoute } from "mcpy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { call, makeEnv, stubNetwork } from "./harness.js";

let network: ReturnType<typeof stubNetwork>;
beforeEach(() => {
  network = stubNetwork();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GET /v1/realestate/fr/property", () => {
  it("reads a point with decimals and a negative longitude, and the home's numbers", async () => {
    const res = await call(`${RestRoute.RealEstateFrProperty}?lat=47.215&lon=-1.56&area_m2=57.9&rooms=3&floor=-1&max_age=0`, { env: makeEnv() });
    expect(ErrorBodySchema.parse(await res.json()).error.code).not.toBe(ErrorCode.InvalidInput);
    expect(network.upstream.some((u) => u.includes("reverse?lat=47.215&lon=-1.56"))).toBe(true);
  });

  it("refuses a call that names no home", async () => {
    const res = await call(`${RestRoute.RealEstateFrProperty}?area_m2=50`, { env: makeEnv() });
    expect(res.status).toBe(400);
    expect(JSON.stringify(ErrorBodySchema.parse(await res.json()).error.details)).toMatch(/pass an address/);
  });
});
