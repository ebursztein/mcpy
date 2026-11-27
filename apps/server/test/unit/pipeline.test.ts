/**
 * The Hono request pipeline (src/http/pipeline.ts): the paths the
 * route-level suites do not reach. An unexpected throw, a bad config,
 * the health check without config, and exact-path matching.
 */

import { ErrorBodySchema, ErrorCode, RestRoute } from "mcpy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { call, captureLogs, makeEnv, stubNetwork } from "./harness.js";

beforeEach(() => void stubNetwork());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const errorOf = async (response: Response) => ErrorBodySchema.parse(await response.json()).error;

describe("request pipeline", () => {
  it("answers an unexpected throw with internal error and the request id, and logs it", async () => {
    const env = makeEnv({ RATE_LIMITER: { limit: () => Promise.reject(new Error("limiter down")) } });
    const { value: response, lines } = await captureLogs(() => call(`${RestRoute.Search}?query=rust`, { env }));
    expect(response.status).toBe(500);
    expect(await errorOf(response)).toMatchObject({ code: ErrorCode.Internal, message: "internal error" });
    expect(response.headers.get("X-Request-Id")).toBeTruthy();
    expect(lines.some((l) => l.message === "unhandled error" && JSON.stringify(l).includes("limiter down"))).toBe(true);
  });

  it("answers a bad config with server misconfigured, and keeps the detail in the log", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await call(RestRoute.Search, { env: makeEnv({ RETRIES: "nine" }) });
    expect(response.status).toBe(500);
    expect(await errorOf(response)).toMatchObject({ code: ErrorCode.Internal, message: "server misconfigured" });
    expect(String(logged.mock.calls[0]?.[0])).toMatch(/configuration error.*RETRIES/);
  });

  it("answers /health without reading the config", async () => {
    const response = await call("/health", { key: null, env: makeEnv({ RETRIES: "nine" }) });
    expect(response.status).toBe(200);
  });

  // Review 2026-11-27: the Hono port changed these from main.
  it("answers a thrown non-Error with internal error and the request id, like any other throw", async () => {
    const env = makeEnv({ RATE_LIMITER: { limit: () => Promise.reject("limiter said no") } });
    const { value: response, lines } = await captureLogs(() => call(`${RestRoute.Search}?query=rust`, { env }));
    expect(response.status).toBe(500);
    expect(await errorOf(response)).toMatchObject({ code: ErrorCode.Internal, message: "internal error" });
    expect(response.headers.get("X-Request-Id")).toBeTruthy();
    expect(lines.some((l) => l.message === "unhandled error" && JSON.stringify(l).includes("limiter said no"))).toBe(true);
  });

  it("answers /v1 itself not found without asking for a key or charging the auth limiter", async () => {
    let charged = 0;
    const env = makeEnv({ AUTH_LIMITER: { limit: async () => ((charged += 1), { success: true }) } });
    const response = await call("/v1", { key: null, env });
    expect(response.status).toBe(404);
    expect((await errorOf(response)).message).toBe("not found");
    expect(charged).toBe(0);
  });

  it("answers /health on any method", async () => {
    for (const method of ["GET", "HEAD", "POST"]) expect((await call("/health", { key: null, method })).status).toBe(200);
  });

  it("matches /mcp and /v1 routes exactly: a trailing slash is not the route", async () => {
    const mcp = await call("/mcp/", { key: null });
    expect(mcp.status).toBe(404);
    expect((await errorOf(mcp)).message).toBe("not found");
    const rest = await call(`${RestRoute.Fetch}/`);
    expect(rest.status).toBe(404);
    expect((await errorOf(rest)).message).toBe(`unknown route ${RestRoute.Fetch}/`);
  });
});
