import { TEMPLATE_REGISTRY } from "@orchestrator/ai";
import { createRun } from "@orchestrator/engine";
import { createTestDatabase, payloadFor } from "@orchestrator/engine/testing";
import type { Handoff, TaskExecutor } from "@orchestrator/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasDb, useTemplateDatabase } from "../testing/fixtures";
import { benchScenario, findScenario } from "./bench";

const plan = TEMPLATE_REGISTRY["market-analysis"].plan();
const usage = {
  inputTokens: 100,
  outputTokens: 50,
  cachedTokens: 0,
  costUsd: 0.001,
  model: "stub",
};
const stub: TaskExecutor = async (input) => {
  const { role, key } = input.task;
  return { payload: (role === "lead" ? plan : payloadFor(role, key)) as Handoff, usage };
};

/**
 * Holds the first `width` researchers until all of them are in flight, so the peak depends on the
 * worker's slots and not on how fast the machine is. The timer only turns a worker that never fills
 * its slots into a failed assertion instead of a hang.
 */
function meetingPoint(width: number) {
  const seen = { inFlight: 0, peak: 0 };
  let open = () => {};
  const met = new Promise<void>((resolve) => (open = resolve));
  const executor: TaskExecutor = async (input, signal) => {
    seen.peak = Math.max(seen.peak, ++seen.inFlight);
    if (seen.inFlight === width) open();
    const giveUp = setTimeout(open, 10_000);
    if (input.task.role === "researcher") await met;
    clearTimeout(giveUp);
    seen.inFlight--;
    return stub(input, signal);
  };
  return { seen, executor };
}

describe.skipIf(!hasDb)("bench smoke (stub executor)", () => {
  let dropTemplate: () => Promise<void>;
  beforeAll(async () => {
    dropTemplate = await useTemplateDatabase();
  });
  afterAll(() => dropTemplate());

  it("runs each concurrency, finishes the run and records telemetry per run", async () => {
    const t = await createTestDatabase({ max: 8 });
    try {
      const scenario = findScenario("market-clean");
      const points = [meetingPoint(1), meetingPoint(4)] as const;
      const executors = points.map((p) => p.executor);
      const runs = await benchScenario({
        handle: t,
        scenario,
        runs: 1,
        concurrencies: [1, 4],
        provider: "fake",
        makeExecutor: () => executors.shift() ?? stub,
      });
      expect(runs.map((r) => [r.concurrency, r.status])).toEqual([
        [1, "completed"],
        [4, "completed"],
      ]);
      const [one, four] = runs;
      expect(one?.tokens).toBe(150 * plan.tasks.length);
      expect(four?.criticalPathBound).toBeGreaterThan(1);
      expect(points.map((p) => p.seen.peak)).toEqual([1, 4]);
      // Attempts of a one-slot run never overlap, so their sum cannot exceed the wall time.
      expect(one?.sequentialMs).toBeGreaterThan(0);
      expect(one?.sequentialMs).toBeLessThanOrEqual(one?.wallMs ?? 0);
    } finally {
      await t.close();
    }
  }, 30_000);

  it("refuses to start while another run is unfinished, since its worker would claim that run too", async () => {
    const t = await createTestDatabase({ max: 8 });
    try {
      const scenario = findScenario("market-clean");
      const opts = {
        handle: t,
        scenario,
        runs: 1,
        concurrencies: [1],
        provider: "fake" as const,
        makeExecutor: () => stub,
      };
      await createRun(t.db, {
        template: scenario.template,
        scenarioId: scenario.id,
        corpusVersion: "v-other",
        provider: "fake",
        tokenBudget: scenario.runTokenBudget,
      });
      await expect(benchScenario(opts)).rejects.toThrow("1 unfinished run");
    } finally {
      await t.close();
    }
  });

  it("refuses an unknown scenario", () => {
    expect(() => findScenario("nope")).toThrow("unknown scenario nope");
  });
});
