// @vitest-environment node
import type { TaskExecutor } from "@orchestrator/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  runWorker: vi.fn(),
  status: "running" as string | null,
  demo: false,
}));

vi.mock("@orchestrator/shared", async (orig) => ({
  ...(await orig<typeof import("@orchestrator/shared")>()),
  getEnv: () => ({ WORKER_CONCURRENCY: 3, PUBLIC_DEMO: state.demo }),
}));
vi.mock("@orchestrator/engine", () => ({
  runWorker: state.runWorker,
  createDailyGuard: () => ({}),
  getRunSnapshot: async () => (state.status ? { run: { status: state.status } } : null),
}));
vi.mock("@orchestrator/ai", () => ({ promptVersionOf: () => "v1" }));
vi.mock("./db", () => ({ getDb: () => ({}), getPool: () => "pool" }));

import { drainRun } from "./runtime";

const executor: TaskExecutor = async () => {
  throw new Error("unused");
};
const RUN = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  state.runWorker.mockReset();
  state.status = "running";
});

describe("drainRun", () => {
  it("runs the worker scoped to the run and returns the run status", async () => {
    state.runWorker.mockResolvedValue(undefined);
    state.status = "completed";
    expect(await drainRun(RUN, { executor })).toBe("completed");
    expect(state.runWorker).toHaveBeenCalledWith(
      expect.objectContaining({ pool: "pool", executor, concurrency: 3, untilRunTerminal: [RUN] }),
    );
  });

  it("aborts the worker when the budget elapses", async () => {
    state.runWorker.mockImplementation(
      ({ signal }: { signal: AbortSignal }) =>
        new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve())),
    );
    expect(await drainRun(RUN, { executor, budgetMs: 30 })).toBe("running");
    expect(state.runWorker.mock.calls[0]?.[0].signal.aborted).toBe(true);
  });

  it("aborts the worker when the caller aborts", async () => {
    const caller = new AbortController();
    state.runWorker.mockImplementation(
      ({ signal }: { signal: AbortSignal }) =>
        new Promise<void>((resolve) => {
          signal.addEventListener("abort", () => resolve());
          caller.abort();
        }),
    );
    await drainRun(RUN, { executor, budgetMs: 60_000, signal: caller.signal });
    expect(state.runWorker.mock.calls[0]?.[0].signal.aborted).toBe(true);
  });
});

describe("demo mode", () => {
  it("refuses to build an executor and never starts a worker", async () => {
    state.demo = true;
    try {
      await expect(drainRun(RUN)).rejects.toThrow("demo_read_only");
      expect(state.runWorker).not.toHaveBeenCalled();
    } finally {
      state.demo = false;
    }
  });
});
