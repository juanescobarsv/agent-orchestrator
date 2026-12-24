// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  provider: "fake",
  corpusVersion: "cv-1" as string | null,
  createRun: vi.fn(),
  corpusError: false,
  CorpusVersionError: class CorpusVersionError extends Error {},
}));

vi.mock("@orchestrator/shared", async (orig) => ({
  ...(await orig<typeof import("@orchestrator/shared")>()),
  getEnv: () => ({ AI_PROVIDER: state.provider }),
}));
vi.mock("@orchestrator/engine", () => ({
  createRun: state.createRun,
  CorpusVersionError: state.CorpusVersionError,
  getCorpusVersion: async () => {
    if (state.corpusError) throw new state.CorpusVersionError("many");
    return state.corpusVersion;
  },
}));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import { availableScenarios, scenarioOptions } from "@/components/run/scenarios";
import { startRun } from "./runs";

const form = (id: string) => {
  const f = new FormData();
  f.set("scenarioId", id);
  return f;
};

beforeEach(() => {
  state.provider = "fake";
  state.corpusVersion = "cv-1";
  state.corpusError = false;
  state.createRun.mockReset();
  state.createRun.mockResolvedValue({ runId: "run-1", planTaskId: "t-1" });
});

describe("availableScenarios", () => {
  it("lists only recorded scenarios in replay mode", () => {
    const replay = availableScenarios("replay");
    expect(replay.length).toBeGreaterThan(0);
    expect(replay.every((s) => s.recorded)).toBe(true);
    expect(availableScenarios("fake").some((s) => !s.recorded)).toBe(true);
  });
});

describe("scenarioOptions", () => {
  it("exposes only id and label", () => {
    const options = scenarioOptions("fake");
    expect(options.length).toBeGreaterThan(0);
    for (const o of options) expect(Object.keys(o).sort()).toEqual(["id", "label"]);
  });
});

describe("startRun", () => {
  it("returns a typed error and creates no run for an unknown scenario", async () => {
    expect(await startRun(null, form("nope"))).toEqual({ error: expect.any(String) });
    expect(state.createRun).not.toHaveBeenCalled();
  });

  it("refuses an unrecorded scenario in replay mode", async () => {
    state.provider = "replay";
    const unrecorded = availableScenarios("fake").find((s) => !s.recorded);
    expect(unrecorded).toBeDefined();
    expect(await startRun(null, form(unrecorded?.id ?? ""))).toEqual({ error: expect.any(String) });
    expect(state.createRun).not.toHaveBeenCalled();
  });

  it("returns an error when the corpus is not seeded", async () => {
    state.corpusVersion = null;
    const scenario = availableScenarios("fake")[0];
    expect(await startRun(null, form(scenario?.id ?? ""))).toEqual({ error: expect.any(String) });
    expect(state.createRun).not.toHaveBeenCalled();
  });

  it("returns an error and creates no run when the corpus has several versions", async () => {
    state.corpusError = true;
    const scenario = availableScenarios("fake")[0];
    expect(await startRun(null, form(scenario?.id ?? ""))).toEqual({
      error: expect.stringContaining("version"),
    });
    expect(state.createRun).not.toHaveBeenCalled();
  });

  it("creates the run and redirects for a valid scenario", async () => {
    const scenario = availableScenarios("fake")[0];
    await expect(startRun(null, form(scenario?.id ?? ""))).rejects.toThrow("REDIRECT /runs/run-1");
    expect(state.createRun).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        template: scenario?.template,
        scenarioId: scenario?.id,
        provider: "fake",
        corpusVersion: "cv-1",
        tokenBudget: scenario?.runTokenBudget,
      }),
    );
  });
});
