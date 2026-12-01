import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { Tx } from "./db/client";
import { runs, tasks } from "./db/schema";
import { appendEventTx } from "./events";

const SKIPPABLE = ["blocked", "ready", "stale"];
const OPEN = ["blocked", "ready", "running", "stale"];

async function skipWhere(tx: Tx, runId: string, reason: string, condition: SQL | undefined) {
  const skipped = await tx
    .update(tasks)
    .set({ status: "skipped", leaseOwner: null, leaseExpiresAt: null })
    .where(and(eq(tasks.runId, runId), inArray(tasks.status, SKIPPABLE), condition))
    .returning({ id: tasks.id, key: tasks.key });
  skipped.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const task of skipped) {
    await appendEventTx(tx, {
      runId,
      type: "task.skipped",
      taskId: task.id,
      payload: { key: task.key, reason },
    });
  }
}

export function skipDependents(tx: Tx, runId: string, taskId: string): Promise<void> {
  const downstream = sql`${tasks.id} in (
    with recursive downstream(id) as (
      select task_id from task_deps where depends_on_task_id = ${taskId}
      union
      select d.task_id from task_deps d join downstream s on d.depends_on_task_id = s.id
    ) select id from downstream)`;
  return skipWhere(tx, runId, "upstream_stopped", downstream);
}

export const skipPending = (tx: Tx, runId: string): Promise<void> =>
  skipWhere(tx, runId, "run_budget_stopped", undefined);

export async function settleRun(tx: Tx, runId: string): Promise<void> {
  const [run] = await tx.select().from(runs).where(eq(runs.id, runId));
  if (!run || run.endedAt) return;
  const rows = await tx
    .select({ status: tasks.status, n: sql<number>`count(*)::int` })
    .from(tasks)
    .where(eq(tasks.runId, runId))
    .groupBy(tasks.status);
  const count = (status: string) => rows.find((r) => r.status === status)?.n ?? 0;
  const open = rows.filter((r) => OPEN.includes(r.status)).reduce((sum, r) => sum + r.n, 0);

  if (open === 0) {
    const stopped = run.status === "budget_stopped" || count("budget_stopped") > 0;
    if (run.status === "planning" && count("failed") === 0 && !stopped) return;
    const status =
      count("failed") > 0 || run.status === "planning"
        ? "failed"
        : stopped
          ? "budget_stopped"
          : "completed";
    await tx
      .update(runs)
      .set({ status, endedAt: sql`now()` })
      .where(eq(runs.id, runId));
    await appendEventTx(tx, { runId, type: "run.completed", payload: { status } });
    return;
  }
  if (run.status === "pausing" && count("running") === 0) {
    await tx.update(runs).set({ status: "paused" }).where(eq(runs.id, runId));
    await appendEventTx(tx, { runId, type: "run.paused" });
  }
}
