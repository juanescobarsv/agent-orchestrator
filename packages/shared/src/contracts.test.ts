import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ExecutorError,
  eventSchema,
  scenarioSchema,
  taskInputSchema,
  type Scenario,
  type TaskExecutor,
  type TaskInput,
  type TaskOutput,
} from "./index";

const usage = { inputTokens: 1, outputTokens: 2, cachedTokens: 0, costUsd: 0, model: "fake" };
const input: TaskInput = {
  run: { id: "r1", template: "market-analysis", corpusVersion: "v1", scenarioId: "market-demo" },
  task: { key: "r1", role: "researcher", spec: {}, tokenBudget: 1000, attemptNo: 1 },
  deps: [],
  passages: [{ documentId: "d", passageId: "p", body: "text" }],
};

describe("executor contract", () => {
  it("lets a function satisfy TaskExecutor and validates TaskInput", async () => {
    const executor: TaskExecutor = async (): Promise<TaskOutput> => ({
      payload: { claims: [], dropped: [] },
      usage,
    });
    const out = await executor(input, new AbortController().signal);
    expect(out.usage.model).toBe("fake");
    expect(taskInputSchema.safeParse(input).success).toBe(true);
    expect(taskInputSchema.safeParse({ ...input, passages: "x" }).success).toBe(false);
  });
  it("ExecutorError carries the code and usage", () => {
    const err = new ExecutorError("timeout", usage);
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({ code: "timeout", usage, name: "ExecutorError" });
    expect(new ExecutorError("aborted").usage).toBeNull();
  });
});

describe("scenario and event schemas", () => {
  const scenario: Scenario = {
    id: "market-demo",
    template: "market-analysis",
    label: "Market demo",
    runTokenBudget: 400000,
    faults: [{ taskKey: "r1", attemptNo: 1, code: "timeout" }],
    taskBudgetOverrides: {},
    recorded: true,
  };
  it("validates a scenario and rejects a bad fault code", () => {
    expect(scenarioSchema.safeParse(scenario).success).toBe(true);
    const bad = { ...scenario, faults: [{ taskKey: "r1", attemptNo: 1, code: "boom" }] };
    expect(scenarioSchema.safeParse(bad).success).toBe(false);
  });
  it("validates an event and rejects an unknown type", () => {
    const event = {
      runId: "3f2b7c1e-4a5d-4c8e-9b1a-2d6e8f0a1b3c",
      seq: 1,
      taskId: null,
      attemptId: null,
      type: "run.created",
      payload: {},
      at: "2026-01-01T00:00:00Z",
    };
    expect(eventSchema.safeParse(event).success).toBe(true);
    expect(eventSchema.safeParse({ ...event, type: "run.exploded" }).success).toBe(false);
  });
});

describe("shared package purity", () => {
  it("imports no node: module outside tests", () => {
    const dir = fileURLToPath(new URL(".", import.meta.url));
    const sources = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter(
      (f) => f.endsWith(".ts") && !f.endsWith(".test.ts"),
    );
    expect(sources.length).toBeGreaterThan(0);
    const offenders = sources.filter((f) =>
      /(?:from|import|require\(|import\()\s*["']node:/.test(readFileSync(dir + f, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});
