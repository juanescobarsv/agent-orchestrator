// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  pauseRun: vi.fn(),
  resumeRun: vi.fn(),
  RunRejection: class RunRejection extends Error {
    constructor(
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  },
}));

vi.mock("@orchestrator/engine", () => ({
  pauseRun: state.pauseRun,
  resumeRun: state.resumeRun,
  RunRejection: state.RunRejection,
  createRun: vi.fn(),
  getCorpusVersion: vi.fn(),
  CorpusVersionError: class extends Error {},
}));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

import { pauseRunAction, resumeRunAction } from "./runs";

const ID = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  state.pauseRun.mockReset();
  state.resumeRun.mockReset();
});

describe("pauseRunAction", () => {
  it("returns the engine status", async () => {
    state.pauseRun.mockResolvedValue({ status: "pausing" });
    expect(await pauseRunAction(ID)).toEqual({ status: "pausing" });
    expect(state.pauseRun).toHaveBeenCalledWith({}, ID);
  });

  it("maps a rejection to its typed message", async () => {
    state.pauseRun.mockRejectedValue(new state.RunRejection("invalid_status", "cannot pause"));
    expect(await pauseRunAction(ID)).toEqual({ error: expect.stringContaining("not in a state") });
  });

  it("rejects a malformed id without calling the engine", async () => {
    expect(await pauseRunAction("x")).toEqual({ error: expect.any(String) });
    expect(state.pauseRun).not.toHaveBeenCalled();
  });

  it("rethrows an unexpected error", async () => {
    state.pauseRun.mockRejectedValue(new Error("boom"));
    await expect(pauseRunAction(ID)).rejects.toThrow("boom");
  });
});

describe("resumeRunAction", () => {
  it("reports running after a resume", async () => {
    state.resumeRun.mockResolvedValue({ resumed: true });
    expect(await resumeRunAction(ID)).toEqual({ status: "running" });
  });

  it("maps not_found to a message", async () => {
    state.resumeRun.mockRejectedValue(new state.RunRejection("not_found", "gone"));
    expect(await resumeRunAction(ID)).toEqual({ error: expect.stringContaining("does not exist") });
  });
});
