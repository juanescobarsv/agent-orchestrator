import type { LiveEvent, RunSnapshot } from "@orchestrator/engine";
import type { RunStatus, TaskStatus } from "@orchestrator/shared";

/** A replay plays the whole recording in this time, whatever the recorded wall time was. */
export const REPLAY_MS = 20_000;

/** When each event shows, in ms from the start of the replay, and the speed against the recording. */
export function replaySchedule(events: readonly LiveEvent[], targetMs = REPLAY_MS) {
  const start = Date.parse(events[0]?.at ?? "");
  let latest = 0;
  // Commits of parallel tasks can carry timestamps a few ms out of seq order; seq wins.
  const offsets = events.map((e) => (latest = Math.max(latest, Date.parse(e.at) - start)));
  const speed = latest > 0 ? latest / targetMs : 1;
  return { offsets: offsets.map((ms) => ms / speed), speed };
}

/** The run as it stood after `events`, rebuilt from the recorded events and the final snapshot. */
export function snapshotAt(final: RunSnapshot, events: readonly LiveEvent[]): RunSnapshot {
  if (events.at(-1)?.type === "run.completed") return final;
  const seen = new Map<string, TaskStatus>();
  const attempts = new Map<string, number>();
  let planned = false;
  let status: RunStatus = "planning";
  for (const { type, taskKey } of events) {
    if (type === "plan.created") {
      planned = true;
      status = "running";
    }
    if (type === "run.pause_requested") status = "pausing";
    if (type === "run.paused") status = "paused";
    if (type === "run.resumed") status = "running";
    if (!taskKey) continue;
    if (type === "task.claimed") {
      seen.set(taskKey, "running");
      attempts.set(taskKey, (attempts.get(taskKey) ?? 0) + 1);
    }
    if (type === "checkpoint.written") seen.set(taskKey, "succeeded");
    if (type === "attempt.failed" || type === "lease.expired") seen.set(taskKey, "ready");
    if (type === "budget.stopped") seen.set(taskKey, "budget_stopped");
    if (type === "task.skipped") seen.set(taskKey, "skipped");
    if (type === "task.invalidated") seen.set(taskKey, "stale");
  }
  const waiting = (key: string): TaskStatus =>
    final.edges.every((e) => e.to !== key || seen.get(e.from) === "succeeded")
      ? "ready"
      : "blocked";
  const tasks = final.tasks
    .filter((t) => planned || t.key === "plan")
    .map((t) => {
      const now = seen.get(t.key) ?? waiting(t.key);
      const settled = now === "succeeded" || now === "budget_stopped";
      return {
        ...t,
        status: now,
        attemptNo: attempts.get(t.key) ?? 0,
        tokensUsed: settled ? t.tokensUsed : 0,
      };
    });
  const keys = new Set(tasks.map((t) => t.key));
  return {
    run: { ...final.run, status, tokensUsed: tasks.reduce((n, t) => n + t.tokensUsed, 0) },
    tasks,
    edges: final.edges.filter((e) => keys.has(e.from) && keys.has(e.to)),
  };
}
