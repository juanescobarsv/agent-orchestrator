export const RUN_STATUSES = [
  "planning",
  "running",
  "pausing",
  "paused",
  "completed",
  "failed",
  "budget_stopped",
] as const;
export const TASK_STATUSES = [
  "blocked",
  "ready",
  "running",
  "succeeded",
  "failed",
  "stale",
  "skipped",
  "budget_stopped",
] as const;
export const ATTEMPT_STATUSES = [
  "running",
  "succeeded",
  "failed",
  "abandoned",
  "budget_stopped",
] as const;
export const CHECKPOINT_KINDS = ["agent_output", "human_edit"] as const;
export const ROLES = ["lead", "researcher", "critic", "analyst", "synthesizer"] as const;
export const EVENT_TYPES = [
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
] as const;
export const ERROR_CODES = [
  "timeout",
  "rate_limited",
  "cli_missing",
  "non_zero_exit",
  "invalid_output",
  "budget_exceeded",
  "replay_miss",
  "daily_limit",
  "aborted",
] as const;
export const NON_RETRYABLE_ERROR_CODES = ["budget_exceeded", "replay_miss", "daily_limit"] as const;

export type RunStatus = (typeof RUN_STATUSES)[number];
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];
export type CheckpointKind = (typeof CHECKPOINT_KINDS)[number];
export type Role = (typeof ROLES)[number];
export type EventType = (typeof EVENT_TYPES)[number];
export type ErrorCode = (typeof ERROR_CODES)[number];

export const RUN_TRANSITIONS = {
  planning: ["running", "failed"],
  running: ["pausing", "completed", "failed", "budget_stopped"],
  pausing: ["paused", "running", "completed", "failed", "budget_stopped"],
  paused: ["running"],
  completed: [],
  failed: [],
  budget_stopped: ["failed"],
} as const satisfies Record<RunStatus, readonly RunStatus[]>;

export const TASK_TRANSITIONS = {
  blocked: ["ready", "skipped"],
  ready: ["running", "skipped", "blocked"],
  running: ["succeeded", "ready", "failed", "budget_stopped"],
  succeeded: ["stale"],
  stale: ["ready", "skipped"],
  failed: [],
  skipped: [],
  budget_stopped: [],
} as const satisfies Record<TaskStatus, readonly TaskStatus[]>;

export const canTransition = (
  table: Readonly<Record<string, readonly string[]>>,
  from: string,
  to: string,
): boolean => table[from]?.includes(to) ?? false;
