import { describe, expect, it } from "vitest";
import {
  ATTEMPT_STATUSES,
  CHECKPOINT_KINDS,
  ERROR_CODES,
  EVENT_TYPES,
  NON_RETRYABLE_ERROR_CODES,
  ROLES,
  RUN_STATUSES,
  RUN_TRANSITIONS,
  TASK_STATUSES,
  TASK_TRANSITIONS,
  canTransition,
} from "./status";

describe("enums", () => {
  it("match architecture section 3", () => {
    expect(RUN_STATUSES).toEqual([
      "planning",
      "running",
      "pausing",
      "paused",
      "completed",
      "failed",
      "budget_stopped",
    ]);
    expect(TASK_STATUSES).toEqual([
      "blocked",
      "ready",
      "running",
      "succeeded",
      "failed",
      "stale",
      "skipped",
      "budget_stopped",
    ]);
    expect(ATTEMPT_STATUSES).toEqual([
      "running",
      "succeeded",
      "failed",
      "abandoned",
      "budget_stopped",
    ]);
    expect(CHECKPOINT_KINDS).toEqual(["agent_output", "human_edit"]);
    expect(ROLES).toEqual(["lead", "researcher", "critic", "analyst", "synthesizer"]);
    expect(EVENT_TYPES).toEqual([
      "run.created",
      "plan.created",
      "task.claimed",
      "checkpoint.written",
      "attempt.failed",
      "lease.expired",
      "task.skipped",
      "budget.stopped",
      "run.pause_requested",
      "run.paused",
      "run.resumed",
      "finding.edited",
      "task.invalidated",
      "run.completed",
    ]);
    expect(ERROR_CODES).toEqual([
      "timeout",
      "rate_limited",
      "cli_missing",
      "non_zero_exit",
      "invalid_output",
      "budget_exceeded",
      "replay_miss",
      "daily_limit",
      "aborted",
    ]);
    expect(NON_RETRYABLE_ERROR_CODES).toEqual(["budget_exceeded", "replay_miss", "daily_limit"]);
  });
});

describe.each([
  ["run", RUN_STATUSES, RUN_TRANSITIONS],
  ["task", TASK_STATUSES, TASK_TRANSITIONS],
] as const)("%s transitions", (_name, statuses, table) => {
  const pairs = statuses.flatMap((from) => statuses.map((to) => [from, to] as const));
  const isListed = (from: string, to: string) =>
    (table as Record<string, readonly string[]>)[from]?.includes(to);
  const allowed = pairs.filter(([from, to]) => isListed(from, to));
  const denied = pairs.filter(([from, to]) => !isListed(from, to));

  it("has a row for every status", () => {
    expect(Object.keys(table).sort()).toEqual([...statuses].sort());
  });
  it("allows every listed transition", () => {
    expect(allowed.length).toBeGreaterThan(0);
    for (const [from, to] of allowed) expect(canTransition(table, from, to)).toBe(true);
  });
  it("rejects at least one transition per status", () => {
    for (const from of statuses) {
      const to = denied.find(([f]) => f === from)?.[1];
      expect(to, `no disallowed target for ${from}`).toBeDefined();
      expect(canTransition(table, from, to as string)).toBe(false);
    }
  });
});

describe("transition tables", () => {
  it("equal the architecture section 3 literals", () => {
    expect(RUN_TRANSITIONS).toEqual({
      planning: ["running", "failed"],
      running: ["pausing", "completed", "failed", "budget_stopped"],
      pausing: ["paused", "running", "completed", "failed", "budget_stopped"],
      paused: ["running"],
      completed: [],
      failed: [],
      budget_stopped: ["failed"],
    });
    expect(TASK_TRANSITIONS).toEqual({
      blocked: ["ready", "skipped"],
      ready: ["running", "skipped", "blocked"],
      running: ["succeeded", "ready", "failed", "budget_stopped"],
      succeeded: ["stale"],
      stale: ["ready", "skipped"],
      failed: [],
      skipped: [],
      budget_stopped: [],
    });
  });
});

describe("pinned transitions", () => {
  it("lets a paused run resume and not complete", () => {
    expect(canTransition(RUN_TRANSITIONS, "paused", "running")).toBe(true);
    expect(canTransition(RUN_TRANSITIONS, "paused", "completed")).toBe(false);
    expect(canTransition(RUN_TRANSITIONS, "completed", "running")).toBe(false);
  });
  it("covers an edit, a skip and a late failure", () => {
    expect(canTransition(TASK_TRANSITIONS, "ready", "blocked")).toBe(true);
    expect(canTransition(TASK_TRANSITIONS, "stale", "skipped")).toBe(true);
    expect(canTransition(RUN_TRANSITIONS, "budget_stopped", "failed")).toBe(true);
  });
  it("lets a succeeded task go stale and not rerun directly", () => {
    expect(canTransition(TASK_TRANSITIONS, "succeeded", "stale")).toBe(true);
    expect(canTransition(TASK_TRANSITIONS, "succeeded", "ready")).toBe(false);
  });
});
