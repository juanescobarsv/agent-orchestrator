import { createLogger } from "@orchestrator/shared";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import { endAttempt } from "./attempt-end";
import { stopRun } from "./budget";
import { backoffDelayMs, loadEngineConfig, type EngineConfig } from "./config";
import type { Db, Tx } from "./db/client";
import { attempts, runs, tasks } from "./db/schema";
import { appendEventTx } from "./events";
import { settleRun, skipDependents } from "./settle";

export type ClaimedTask = {
  taskId: string;
  runId: string;
  key: string;
  role: string;
  spec: unknown;
  attemptNo: number;
  attemptId: string;
  tokenBudget: number;
  leaseExpiresAt: Date;
};

const log = createLogger();

const CANDIDATE_RUNS = 50;

const interval = (ms: number) => sql`(${ms} * interval '1 millisecond')`;

type RunCursor = { startedAt: string; id: string };

async function candidateRuns(db: Db, after: RunCursor | null): Promise<RunCursor[]> {
  const { rows } = await db.execute<{ id: string; started_at: string }>(sql`
    select r.id, r.started_at::text as started_at from runs r
    where r.status in ('planning', 'running', 'pausing', 'budget_stopped')
      and (${after === null} or (r.started_at, r.id) > (${after?.startedAt ?? "-infinity"}::timestamptz, ${after?.id ?? "00000000-0000-0000-0000-000000000000"}::uuid))
      and exists (
        select 1 from tasks t
        where t.run_id = r.id
          and ((t.status = 'ready' and t.run_after <= now() and r.status in ('planning', 'running'))
            or (t.status = 'running' and t.lease_expires_at <= now()))
      )
    order by r.started_at, r.id
    limit ${CANDIDATE_RUNS}`);
  return rows.map((row) => ({ id: row.id, startedAt: row.started_at }));
}

async function reclaimExpired(
  tx: Tx,
  { id: runId, status: runStatus }: { id: string; status: string },
  config: EngineConfig,
): Promise<void> {
  const expired = await tx
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.runId, runId),
        eq(tasks.status, "running"),
        lte(tasks.leaseExpiresAt, sql`now()`),
      ),
    )
    .orderBy(asc(tasks.key))
    .for("update");
  for (const task of expired) {
    const attemptId = await endAttempt(tx, task, { status: "abandoned" });
    const exhausted = runStatus === "budget_stopped" || task.attemptNo >= task.maxAttempts;
    const delayMs = backoffDelayMs(config, task.attemptNo);
    await tx
      .update(tasks)
      .set({
        status: exhausted ? "failed" : "ready",
        leaseOwner: null,
        leaseExpiresAt: null,
        ...(exhausted ? {} : { runAfter: sql`now() + ${interval(delayMs)}` }),
      })
      .where(eq(tasks.id, task.id));
    await appendEventTx(tx, {
      runId,
      type: "lease.expired",
      taskId: task.id,
      attemptId,
      payload: {
        key: task.key,
        attemptNo: task.attemptNo,
        workerId: task.leaseOwner,
        outcome: exhausted ? "failed" : "retry",
        ...(exhausted ? {} : { backoffMs: delayMs }),
      },
    });
    if (exhausted) await skipDependents(tx, runId, task.id);
  }
  if (expired.length > 0) await settleRun(tx, runId);
}

async function claimFromRun(
  tx: Tx,
  runId: string,
  workerId: string,
  slots: number,
  config: EngineConfig,
): Promise<ClaimedTask[]> {
  const locked = await tx.execute<{ id: string }>(
    sql`select id from runs where id = ${runId} and status in ('planning', 'running', 'pausing', 'budget_stopped') for update skip locked`,
  );
  if (locked.rows.length === 0) return [];
  const [current] = await tx.select().from(runs).where(eq(runs.id, runId));
  if (!current) return [];
  await reclaimExpired(tx, current, config);

  const [run] = await tx.select().from(runs).where(eq(runs.id, runId));
  if (!run || (run.status !== "planning" && run.status !== "running")) return [];
  const due = await tx
    .select()
    .from(tasks)
    .where(and(eq(tasks.runId, runId), eq(tasks.status, "ready"), lte(tasks.runAfter, sql`now()`)))
    .orderBy(asc(tasks.runAfter), asc(tasks.key))
    .for("update");

  let reservedNow = 0;
  let unreservable = false;
  const claimed: ClaimedTask[] = [];
  for (const task of due) {
    if (claimed.length >= slots) break;
    if (run.tokensReserved + run.tokensUsed + reservedNow + task.tokenBudget > run.tokenBudget) {
      unreservable = true;
      continue;
    }
    reservedNow += task.tokenBudget;
    const attemptNo = task.attemptNo + 1;
    const [lease] = await tx
      .update(tasks)
      .set({
        status: "running",
        attemptNo,
        leaseOwner: workerId,
        leaseExpiresAt: sql`now() + ${interval(config.leaseMs)}`,
      })
      .where(eq(tasks.id, task.id))
      .returning({ leaseExpiresAt: tasks.leaseExpiresAt });
    const [attempt] = await tx
      .insert(attempts)
      .values({ taskId: task.id, runId, attemptNo, workerId })
      .returning({ id: attempts.id });
    if (!lease?.leaseExpiresAt || !attempt) throw new Error(`claim of task ${task.id} failed`);
    await appendEventTx(tx, {
      runId,
      type: "task.claimed",
      taskId: task.id,
      attemptId: attempt.id,
      payload: { key: task.key, attemptNo, workerId },
    });
    claimed.push({
      taskId: task.id,
      runId,
      key: task.key,
      role: task.role,
      spec: task.spec,
      attemptNo,
      attemptId: attempt.id,
      tokenBudget: task.tokenBudget,
      leaseExpiresAt: lease.leaseExpiresAt,
    });
  }
  if (claimed.length === 0 && unreservable && run.tokensReserved === 0) {
    await stopRun(tx, runId, "token_budget");
  }
  if (claimed.length > 0) {
    await tx
      .update(runs)
      .set({ tokensReserved: sql`${runs.tokensReserved} + ${reservedNow}` })
      .where(eq(runs.id, runId));
  }
  return claimed;
}

export async function claim(
  db: Db,
  workerId: string,
  slots: number,
  config: EngineConfig = loadEngineConfig(),
): Promise<ClaimedTask[]> {
  const claimed: ClaimedTask[] = [];
  if (slots <= 0) return claimed;
  let cursor: RunCursor | null = null;
  try {
    while (claimed.length < slots) {
      const page = await candidateRuns(db, cursor);
      for (const run of page) {
        const remaining = slots - claimed.length;
        if (remaining <= 0) break;
        claimed.push(
          ...(await db.transaction((tx) => claimFromRun(tx, run.id, workerId, remaining, config))),
        );
      }
      if (page.length < CANDIDATE_RUNS) break;
      cursor = page[page.length - 1] ?? null;
    }
  } catch (error) {
    // Each run commits on its own, so the tasks claimed so far are leased and must be started.
    if (claimed.length === 0) throw error;
    log.warn("claim_partial", { code: String((error as Error)?.cause ?? error) });
  }
  return claimed;
}

export async function heartbeat(
  db: Db,
  lease: { taskId: string; workerId: string; attemptNo: number },
  config: EngineConfig = loadEngineConfig(),
): Promise<boolean> {
  const rows = await db
    .update(tasks)
    .set({ leaseExpiresAt: sql`now() + ${interval(config.leaseMs)}` })
    .where(
      and(
        eq(tasks.id, lease.taskId),
        eq(tasks.status, "running"),
        eq(tasks.leaseOwner, lease.workerId),
        eq(tasks.attemptNo, lease.attemptNo),
        sql`${tasks.leaseExpiresAt} > now()`,
      ),
    )
    .returning({ id: tasks.id });
  return rows.length === 1;
}
