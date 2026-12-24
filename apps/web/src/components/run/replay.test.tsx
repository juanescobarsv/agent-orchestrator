import type { LiveEvent, RunSnapshot } from "@orchestrator/engine";
import type { EventType } from "@orchestrator/shared";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { replaySchedule, snapshotAt } from "./replay";
import { ReplayRun } from "./replay-run";
import { timingNote } from "./timing-note";

const task = (key: string, role: "lead" | "researcher" | "critic", tokensUsed: number) => ({
  key,
  role,
  status: "succeeded" as const,
  attemptNo: 1,
  maxAttempts: 3,
  tokenBudget: 1000,
  tokensUsed,
});
const FINAL: RunSnapshot = {
  run: {
    id: "11111111-1111-4111-8111-111111111111",
    template: "market-analysis",
    scenarioId: "market-demo",
    provider: "claude-cli",
    status: "completed",
    tokenBudget: 10_000,
    tokensUsed: 600,
    planSource: "model",
  },
  tasks: [
    task("critic-1", "critic", 300),
    task("plan", "lead", 100),
    task("r-1", "researcher", 200),
  ],
  edges: [
    { from: "plan", to: "r-1" },
    { from: "r-1", to: "critic-1" },
  ],
};
const ROWS: [EventType, string | null, number][] = [
  ["run.created", null, 0],
  ["task.claimed", "plan", 1],
  ["plan.created", "plan", 11],
  ["checkpoint.written", "plan", 10],
  ["task.claimed", "r-1", 12],
  ["attempt.failed", "r-1", 13],
  ["task.claimed", "r-1", 15],
  ["checkpoint.written", "r-1", 25],
  ["task.claimed", "critic-1", 26],
  ["checkpoint.written", "critic-1", 40],
  ["run.completed", null, 40],
];
const EVENTS: LiveEvent[] = ROWS.map(([type, taskKey, sec], i) => ({
  seq: i + 1,
  type,
  taskKey,
  at: new Date(Date.UTC(2026, 0, 1, 0, 0, sec)).toISOString(),
}));
const statuses = (n: number) =>
  Object.fromEntries(snapshotAt(FINAL, EVENTS.slice(0, n)).tasks.map((t) => [t.key, t.status]));

describe("snapshotAt", () => {
  it("rebuilds task states from the events seen so far", () => {
    expect(statuses(2)).toEqual({ plan: "running" });
    expect(statuses(4)).toEqual({ plan: "succeeded", "r-1": "ready", "critic-1": "blocked" });
    expect(statuses(5)["r-1"]).toBe("running");
    expect(statuses(6)["r-1"]).toBe("ready");
    expect(statuses(8)).toEqual({ plan: "succeeded", "r-1": "succeeded", "critic-1": "ready" });
  });
  it("counts tokens only for settled tasks and ends on the stored snapshot", () => {
    expect(snapshotAt(FINAL, EVENTS.slice(0, 1)).run).toMatchObject({
      status: "planning",
      tokensUsed: 0,
    });
    expect(snapshotAt(FINAL, EVENTS.slice(0, 8)).run).toMatchObject({
      status: "running",
      tokensUsed: 300,
    });
    expect(snapshotAt(FINAL, EVENTS)).toBe(FINAL);
  });
});

describe("replaySchedule", () => {
  it("scales the recorded offsets, never goes backwards and reports the speed", () => {
    const { offsets, speed } = replaySchedule(EVENTS, 20_000);
    expect(speed).toBe(2);
    expect(offsets.slice(0, 5)).toEqual([0, 500, 5500, 5500, 6000]);
    expect(offsets.at(-1)).toBe(20_000);
  });
});

describe("ReplayRun", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  const rowsShown = () =>
    within(screen.getByRole("list", { name: "Run events" })).getAllByRole("listitem").length;

  it("reveals events over time, then finishes; skip and replay again work", () => {
    render(<ReplayRun snapshot={FINAL} events={EVENTS} durationMs={20_000} />);
    expect(rowsShown()).toBe(1);
    expect(screen.getByTestId("replay-note")).toHaveTextContent("2.0x the recorded speed");
    const step = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
    step(499);
    expect(rowsShown()).toBe(1);
    step(1);
    expect(rowsShown()).toBe(2);
    step(4999);
    expect(rowsShown()).toBe(2);
    step(1);
    expect(rowsShown()).toBe(3);
    for (let i = 0; i < 60; i++) step(500);
    expect(rowsShown()).toBe(EVENTS.length);
    expect(screen.getByTestId("replay-note")).toHaveTextContent("Replay finished");
    fireEvent.click(screen.getByRole("button", { name: "Replay again" }));
    expect(rowsShown()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Skip to end" }));
    expect(rowsShown()).toBe(EVENTS.length);
  });
});

describe("timingNote", () => {
  it("labels replayed and recorded runs, and leaves live runs alone", () => {
    expect(timingNote("replay", "replay")).toMatch(/^Replay speed/);
    expect(timingNote("claude-cli", "replay")).toMatch(/^Recorded run/);
    expect(timingNote("claude-cli", "claude-cli")).toBeNull();
  });
});
