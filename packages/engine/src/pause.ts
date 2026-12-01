import { and, eq, sql } from "drizzle-orm";
import { lockRun, type Db } from "./db/client";
import { runs, tasks } from "./db/schema";
import { RunRejection } from "./errors";
import { appendEventTx } from "./events";
import { promote } from "./promote";

export function pauseRun(db: Db, runId: string): Promise<{ status: "pausing" | "paused" }> {
  return db.transaction(async (tx) => {
    const run = await lockRun(tx, runId);
    if (run.status !== "running") {
      throw new RunRejection("invalid_status", `cannot pause a run that is ${run.status}`);
    }
    await appendEventTx(tx, { runId, type: "run.pause_requested" });
    const [inFlight] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(tasks)
      .where(and(eq(tasks.runId, runId), eq(tasks.status, "running")));
    if ((inFlight?.n ?? 0) > 0) {
      await tx.update(runs).set({ status: "pausing" }).where(eq(runs.id, runId));
      return { status: "pausing" as const };
    }
    await tx.update(runs).set({ status: "paused" }).where(eq(runs.id, runId));
    await appendEventTx(tx, { runId, type: "run.paused" });
    return { status: "paused" as const };
  });
}

export function resumeRun(db: Db, runId: string): Promise<{ resumed: boolean }> {
  return db.transaction(async (tx) => {
    const run = await lockRun(tx, runId);
    if (run.status === "running") return { resumed: false };
    if (run.status !== "pausing" && run.status !== "paused") {
      throw new RunRejection("invalid_status", `cannot resume a run that is ${run.status}`);
    }
    await tx.update(runs).set({ status: "running" }).where(eq(runs.id, runId));
    await promote(tx, runId);
    await appendEventTx(tx, { runId, type: "run.resumed" });
    return { resumed: true };
  });
}
