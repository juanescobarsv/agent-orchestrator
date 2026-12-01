import type { AttemptStatus, ErrorCode, Usage } from "@orchestrator/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Tx } from "./db/client";
import { attempts, runs } from "./db/schema";

export type EndingTask = { id: string; runId: string; attemptNo: number; tokenBudget: number };

export type AttemptOutcome = {
  status: Exclude<AttemptStatus, "running">;
  errorCode?: ErrorCode;
  usage?: Usage | null;
  provider?: string;
  inputHash?: string;
};

export async function endAttempt(
  tx: Tx,
  task: EndingTask,
  outcome: AttemptOutcome,
): Promise<string | null> {
  const usage = outcome.usage ?? null;
  const [ended] = await tx
    .update(attempts)
    .set({
      status: outcome.status,
      errorCode: outcome.errorCode ?? null,
      endedAt: sql`now()`,
      inputHash: outcome.inputHash ?? null,
      ...(usage
        ? {
            provider: outcome.provider ?? null,
            model: usage.model,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            cachedTokens: usage.cachedTokens,
            estCostUsd: String(usage.costUsd),
          }
        : {}),
    })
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
    .set({
      tokensReserved: sql`greatest(${runs.tokensReserved} - ${task.tokenBudget}, 0)`,
      ...(usage
        ? {
            tokensUsed: sql`${runs.tokensUsed} + ${usage.inputTokens + usage.outputTokens}`,
            estCostUsd: sql`${runs.estCostUsd} + ${usage.costUsd}`,
          }
        : {}),
    })
    .where(eq(runs.id, task.runId));
  return ended.id;
}
