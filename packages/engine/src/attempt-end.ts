import type { AttemptStatus, ErrorCode } from "@orchestrator/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Tx } from "./db/client";
import { attempts, runs } from "./db/schema";

export type EndingTask = { id: string; runId: string; attemptNo: number; tokenBudget: number };

export async function endAttempt(
  tx: Tx,
  task: EndingTask,
  outcome: { status: Exclude<AttemptStatus, "running">; errorCode?: ErrorCode },
): Promise<string | null> {
  const [ended] = await tx
    .update(attempts)
    .set({ status: outcome.status, errorCode: outcome.errorCode ?? null, endedAt: sql`now()` })
    .where(
      and(
        eq(attempts.taskId, task.id),
        eq(attempts.attemptNo, task.attemptNo),
        isNull(attempts.endedAt),
      ),
    )
    .returning({ id: attempts.id });
  if (!ended) return null;
  await tx
    .update(runs)
    .set({ tokensReserved: sql`greatest(${runs.tokensReserved} - ${task.tokenBudget}, 0)` })
    .where(eq(runs.id, task.runId));
  return ended.id;
}
