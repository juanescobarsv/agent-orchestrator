import {
  handoffSchemaFor,
  NON_RETRYABLE_ERROR_CODES,
  type ErrorCode,
  usageSchema,
  type Plan,
  type Role,
  type Usage,
} from "@orchestrator/shared";
import { and, eq, sql } from "drizzle-orm";
import { endAttempt } from "./attempt-end";
import { backoffDelayMs, loadEngineConfig, type EngineConfig } from "./config";
import { lockRun, type Db, type Tx } from "./db/client";
import { checkpoints, tasks } from "./db/schema";
import { appendEventTx } from "./events";
import { hashJson } from "./hash";
import { materializePlan } from "./plan";
import { promote } from "./promote";
import { settleRun, skipDependents } from "./settle";

export type Lease = { taskId: string; runId: string; workerId: string; attemptNo: number };

export class LeaseLost extends Error {
  constructor(readonly lease: Lease) {
    super(`lease lost for task ${lease.taskId} attempt ${lease.attemptNo}`);
    this.name = "LeaseLost";
  }
}

export type SuccessResult = { payload: unknown; usage: Usage; inputHash: string };
export type CommitHooks = { afterCheckpoint?: () => void | Promise<void> };
export type FailureResult = { errorCode: ErrorCode; usage?: Usage | null; injected?: boolean };
export type FailureOutcome = "retry" | "failed" | "budget_stopped";

async function fence(tx: Tx, lease: Lease) {
  const [task] = await tx
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.id, lease.taskId),
        eq(tasks.runId, lease.runId),
        eq(tasks.status, "running"),
        eq(tasks.leaseOwner, lease.workerId),
        eq(tasks.attemptNo, lease.attemptNo),
        sql`${tasks.leaseExpiresAt} > now()`,
      ),
    )
    .for("update");
  if (!task) throw new LeaseLost(lease);
  return task;
}

export async function commitSuccess(
  db: Db,
  lease: Lease,
  result: SuccessResult,
  hooks: CommitHooks = {},
  config: EngineConfig = loadEngineConfig(),
): Promise<{ checkpointId: string; version: number }> {
  const usage = usageSchema.parse(result.usage);
  return db.transaction(async (tx) => {
    const run = await lockRun(tx, lease.runId);
    const task = await fence(tx, lease);
    const payload = handoffSchemaFor(task.role as Role).parse(result.payload);

    const [latest] = await tx
      .select({ version: sql<number>`coalesce(max(${checkpoints.version}), 0)::int` })
      .from(checkpoints)
      .where(eq(checkpoints.taskId, task.id));
    const version = (latest?.version ?? 0) + 1;
    const attemptId = await endAttempt(tx, task, {
      status: "succeeded",
      usage,
      provider: run.provider,
      inputHash: result.inputHash,
    });
    if (!attemptId) throw new LeaseLost(lease);
    const [checkpoint] = await tx
      .insert(checkpoints)
      .values({
        taskId: task.id,
        version,
        kind: "agent_output",
        attemptId,
        author: task.role,
        payload,
        payloadHash: hashJson(payload),
        inputHash: result.inputHash,
      })
      .returning({ id: checkpoints.id });
    if (!checkpoint) throw new Error("checkpoint insert returned no row");
    await hooks.afterCheckpoint?.();
    await tx
      .update(tasks)
      .set({
        status: "succeeded",
        leaseOwner: null,
        leaseExpiresAt: null,
        currentCheckpointId: checkpoint.id,
      })
      .where(eq(tasks.id, task.id));

    if (task.role === "lead" && task.key === "plan")
      await materializePlan(tx, run, task.id, payload as Plan, config);
    await promote(tx, task.runId);
    await appendEventTx(tx, {
      runId: task.runId,
      type: "checkpoint.written",
      taskId: task.id,
      attemptId,
      payload: { key: task.key, version, attemptNo: task.attemptNo },
    });
    await settleRun(tx, task.runId);
    return { checkpointId: checkpoint.id, version };
  });
}

export async function commitFailure(
  db: Db,
  lease: Lease,
  failure: FailureResult,
  config: EngineConfig = loadEngineConfig(),
  random: () => number = Math.random,
): Promise<FailureOutcome> {
  const usage = failure.usage == null ? null : usageSchema.parse(failure.usage);
  return db.transaction(async (tx) => {
    const run = await lockRun(tx, lease.runId);
    const task = await fence(tx, lease);
    const release = { leaseOwner: null, leaseExpiresAt: null };

    if (failure.errorCode === "budget_exceeded") {
      const attemptId = await endAttempt(tx, task, {
        status: "budget_stopped",
        errorCode: failure.errorCode,
        usage,
      });
      await tx
        .update(tasks)
        .set({ status: "budget_stopped", ...release })
        .where(eq(tasks.id, task.id));
      const used = usage ? usage.inputTokens + usage.outputTokens : 0;
      await appendEventTx(tx, {
        runId: task.runId,
        type: "budget.stopped",
        taskId: task.id,
        attemptId,
        payload: { scope: "task", key: task.key, tokenBudget: task.tokenBudget, tokensUsed: used },
      });
      await skipDependents(tx, task.runId, task.id);
      await settleRun(tx, task.runId);
      return "budget_stopped";
    }

    const attemptId = await endAttempt(tx, task, {
      status: "failed",
      errorCode: failure.errorCode,
      usage,
    });
    const retry =
      run.status !== "budget_stopped" &&
      !(NON_RETRYABLE_ERROR_CODES as readonly string[]).includes(failure.errorCode) &&
      task.attemptNo < task.maxAttempts;
    const backoffMs = retry ? backoffDelayMs(config, task.attemptNo, random) : 0;
    await tx
      .update(tasks)
      .set(
        retry
          ? {
              status: "ready",
              runAfter: sql`now() + (${backoffMs} * interval '1 millisecond')`,
              ...release,
            }
          : { status: "failed", ...release },
      )
      .where(eq(tasks.id, task.id));
    await appendEventTx(tx, {
      runId: task.runId,
      type: "attempt.failed",
      taskId: task.id,
      attemptId,
      payload: {
        key: task.key,
        attemptNo: task.attemptNo,
        errorCode: failure.errorCode,
        retry,
        ...(retry ? { backoffMs } : {}),
        ...(failure.injected ? { injected: true } : {}),
      },
    });
    if (!retry) await skipDependents(tx, task.runId, task.id);
    await settleRun(tx, task.runId);
    return retry ? "retry" : "failed";
  });
}
