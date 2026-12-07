import { describe, expect, it, vi } from "vitest";
import { CircuitBreaker } from "../../src/engine/breaker.js";
import { Engine, EngineLimitsSchema } from "../../src/engine/engine.js";
import { SpendMeter } from "../../src/engine/meter.js";
import { HttpClient } from "../../src/http/client.js";
import { decide } from "../../src/services/decide.js";
import { ErrorCode, LayeredCache } from "mcpy";
import { workersAiDecisions, WorkersAiModel, type DecisionProvider, type DecisionRequest } from "mcpy/providers";
import { Telemetry } from "mcpy/telemetry";

const REQUEST: DecisionRequest = {
  state: { title: "PS5 Pro console cover" },
  questions: {
    match: { type: "yes_no", ask: "Is it a console?" },
    kind: { type: "choice", ask: "What is it?", options: { console: "The console", accessory: "An accessory" } },
    quality: { type: "score", ask: "How complete?", levels: ["parts", "partial", "complete"] },
  },
};
// Answers as Clef states them (its published output schema; noul live 2026-11-30).
const RAW = {
  model: "clef",
  answers: {
    match: { type: "noul", noul: 0.04 },
    kind: { type: "choice", choice: "accessory", probabilities: { console: 0.1, accessory: 0.9 }, confidence: 0.8 },
    quality: { type: "score", score: 0.4, legend: { "0": "parts" }, probabilities: { "0": 0.7, "1": 0.2, "2": 0.1 }, confidence: 0.5 },
  },
  usage: { input_tokens: 200, output_tokens: 0 },
};
const ANSWERS = {
  match: { type: "yes_no", probability: 0.04 },
  kind: { type: "choice", choice: "accessory", probabilities: { console: 0.1, accessory: 0.9 } },
  quality: { type: "score", score: 0.4, probabilities: { "0": 0.7, "1": 0.2, "2": 0.1 } },
};

function setup(providers: DecisionProvider[], limits: object = {}) {
  const engine = new Engine({
    pageProviders: [], searchProviders: [], paperProviders: [], decisionProviders: providers,
    cache: new LayeredCache(), http: new HttpClient({ fetch: globalThis.fetch, retry: { retries: 0 } as never }), breaker: new CircuitBreaker({ threshold: 5, cooldownMs: 1000 } as never),
    limits: EngineLimitsSchema.parse(limits), userAgents: { defaultProfile: "default" },
  });
  const telemetry = Telemetry.noop();
  const meter = new SpendMeter();
  const scope = { telemetry, parent: telemetry.startSpan("t" as never, {}).context, meter };
  return { run: (req = REQUEST) => decide(engine, req, scope), meter };
}
const fake = (id: string, answer: () => Promise<unknown>, costPerCall = 0.01) => ({ id, costPerCall, decide: vi.fn(answer) }) as unknown as DecisionProvider & { decide: ReturnType<typeof vi.fn> };

describe("the Workers AI adapter", () => {
  it("sends Clef its question types and returns typed answers", async () => {
    const run = vi.fn(async () => RAW);
    const { run: ask } = setup([workersAiDecisions({ model: WorkersAiModel.Clef, run })]);
    const served = await ask();
    expect(run).toHaveBeenCalledWith("@cf/cloudflare/clef", {
      model: "clef",
      state: REQUEST.state,
      questions: {
        match: { type: "noul", instructions: "Is it a console?" },
        kind: { type: "choice", instructions: "What is it?", criteria: { console: "The console", accessory: "An accessory" } },
        quality: { type: "score", instructions: "How complete?", criteria: ["parts", "partial", "complete"] },
      },
    });
    expect(served.value).toEqual(ANSWERS);
  });

  it.each<[string, unknown]>([
    ["an answer missing", { ...RAW, answers: { match: RAW.answers.match } }],
    ["an answer of another type", { ...RAW, answers: { ...RAW.answers, match: RAW.answers.kind } }],
    ["a probability outside 0..1", { ...RAW, answers: { ...RAW.answers, match: { type: "noul", noul: 7 } } }],
    ["no answers", { response: "hi" }],
  ])("refuses %s instead of guessing", async (_label, raw) => {
    const { run } = setup([workersAiDecisions({ model: WorkersAiModel.Clef, run: async () => raw })]);
    await expect(run()).rejects.toMatchObject({ code: ErrorCode.UpstreamFailed });
  });

  it("prices a call by its input, the lite model at about a sixth", () => {
    const run = async () => RAW;
    const clef = workersAiDecisions({ model: WorkersAiModel.Clef, run }).costOf!(REQUEST);
    const lite = workersAiDecisions({ model: WorkersAiModel.ClefFlash, run }).costOf!(REQUEST);
    expect(clef).toBeGreaterThan(0);
    expect(clef / lite).toBeCloseTo(0.24 / 0.038, 1);
  });
});

describe("decide()", () => {
  it("asks the next model when one fails, and counts what both cost", async () => {
    const first = fake("a", async () => { throw new Error("429"); });
    const second = fake("b", async () => ANSWERS, 0.002);
    const { run, meter } = setup([first, second]);
    expect((await run()).provider).toBe("b");
    expect(meter.spentUsd).toBeCloseTo(0.012);
  });

  it("gives a slow model only its own short time", async () => {
    const slow = fake("a", () => new Promise(() => undefined));
    const { run } = setup([slow, fake("b", async () => ANSWERS)], { decisionTimeoutMs: 500 });
    const t = Date.now();
    expect((await run()).provider).toBe("b");
    expect(Date.now() - t).toBeLessThan(1_500);
  });

  it("answers the same question from the cache, for nothing", async () => {
    const p = fake("a", async () => ANSWERS);
    const { run, meter } = setup([p]);
    await run();
    const again = await run();
    expect(again.value).toEqual(ANSWERS);
    expect(p.decide).toHaveBeenCalledTimes(1);
    expect(meter.spentUsd).toBe(0.01);
    await run({ ...REQUEST, state: { title: "another" } });
    expect(p.decide).toHaveBeenCalledTimes(2);
  });

  it("says so when no model is configured", async () => {
    await expect(setup([]).run()).rejects.toMatchObject({ code: ErrorCode.NoProviders });
  });

  it("refuses a request no model can take", async () => {
    const { run } = setup([fake("a", async () => ANSWERS)]);
    await expect(run({ state: "x", questions: {} })).rejects.toMatchObject({ code: ErrorCode.InvalidInput });
    await expect(run({ state: "x", questions: Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`q${i}`, { type: "yes_no", ask: "?" }])) } as DecisionRequest)).rejects.toMatchObject({ code: ErrorCode.InvalidInput });
  });
});
