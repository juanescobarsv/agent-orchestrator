import {
  createLogger,
  ExecutorError,
  handoffSchemaFor,
  taskInputSchema,
  usageSchema,
  type ErrorCode,
  type Role,
  type TaskExecutor,
  type TaskInput,
  type Usage,
} from "@orchestrator/shared";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import {
  commitFailure,
  commitSuccess,
  LeaseLost,
  type FailureOutcome,
  type FailureResult,
  type Lease,
} from "./commit";
import { loadEngineConfig, type EngineConfig } from "./config";
import * as schema from "./db/schema";
import type { Db } from "./db/client";
import { taskInputHash } from "./input-hash";
import { PlanInvalid } from "./plan";
import { claim, heartbeat, type ClaimedTask } from "./queue";

export type WorkerOutcome = "succeeded" | FailureOutcome | "lease_lost";

export type WorkerHooks = {
  beforeProvider?: (task: ClaimedTask) => void | Promise<void>;
  afterProvider?: (task: ClaimedTask) => void | Promise<void>;
  inCommit?: (task: ClaimedTask) => void | Promise<void>;
  afterCommit?: (task: ClaimedTask, outcome: WorkerOutcome) => void | Promise<void>;
};

export type RunWorkerOptions = {
  pool: Pool;
  executor: TaskExecutor;
  /** The prompt version the executor uses for a role; it is part of every stored input hash. */
  promptVersionOf: (role: Role) => string;
  workerId: string;
  concurrency: number;
  signal: AbortSignal;
  hooks?: WorkerHooks;
  untilRunTerminal?: readonly string[];
  config?: EngineConfig;
};

const log = createLogger();

/** With the default poll interval the worker rides out about a minute of failed polls, then gives up. */
const MAX_POLL_FAILURES = 8;
const MAX_POLL_BACKOFF_MS = 30_000;
const MAX_FAILURE_COMMITS = 3;

const delay = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });

async function buildInput(db: Db, c: ClaimedTask): Promise<TaskInput> {
  const [run] = await db.select().from(schema.runs).where(eq(schema.runs.id, c.runId));
  if (!run) throw new Error(`run ${c.runId} not found`);
  const upstream = await db
    .select({
      id: schema.tasks.id,
      key: schema.tasks.key,
      role: schema.tasks.role,
      payload: schema.checkpoints.payload,
    })
    .from(schema.taskDeps)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.taskDeps.dependsOnTaskId))
    .innerJoin(schema.checkpoints, eq(schema.checkpoints.id, schema.tasks.currentCheckpointId))
    .where(and(eq(schema.taskDeps.taskId, c.taskId), eq(schema.taskDeps.runId, c.runId)));
  const critics = upstream.filter((d) => d.role === "critic").map((d) => d.id);
  const researchers = critics.length
    ? await db
        .select({ criticId: schema.taskDeps.taskId, key: schema.tasks.key })
        .from(schema.taskDeps)
        .innerJoin(schema.tasks, eq(schema.tasks.id, schema.taskDeps.dependsOnTaskId))
        .where(and(inArray(schema.taskDeps.taskId, critics), eq(schema.tasks.role, "researcher")))
    : [];
  // The critic role reviews its first researcher in key order, the order `deps` is sent in.
  const reviewedBy = (criticId: string) =>
    researchers
      .filter((r) => r.criticId === criticId)
      .map((r) => r.key)
      .sort((a, b) => (a < b ? -1 : 1))[0];
  return taskInputSchema.parse({
    run: {
      id: run.id,
      template: run.template,
      corpusVersion: run.corpusVersion,
      scenarioId: run.scenarioId ?? "none",
    },
    task: {
      key: c.key,
      role: c.role,
      spec: c.spec,
      tokenBudget: c.tokenBudget,
      attemptNo: c.attemptNo,
    },
    deps: upstream
      .map((d) => ({
        key: d.key,
        role: d.role,
        payload: handoffSchemaFor(d.role as Role).parse(d.payload),
        ...(d.role === "critic" ? { reviews: reviewedBy(d.id) } : {}),
      }))
      .sort((a, b) => (a.key < b.key ? -1 : 1)),
    passages: [],
  });
}

function salvageUsage(raw: unknown): Usage | null {
  const parsed = usageSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const count = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : 0);
  const cost = typeof r.costUsd === "number" && Number.isFinite(r.costUsd) && r.costUsd >= 0;
  return {
    inputTokens: count(r.inputTokens),
    outputTokens: count(r.outputTokens),
    cachedTokens: count(r.cachedTokens),
    costUsd: cost ? (r.costUsd as number) : 0,
    model: typeof r.model === "string" && r.model.length > 0 ? r.model : "unknown",
  };
}

function failureOf(
  error: unknown,
  usage: Usage | null,
): { code: ErrorCode; usage: Usage | null; injected?: boolean } {
  if (error instanceof ExecutorError) {
    return {
      code: error.code,
      usage: salvageUsage(error.usage) ?? usage,
      injected: error.injected,
    };
  }
  if (error instanceof PlanInvalid || (error as Error)?.name === "ZodError") {
    return { code: "invalid_output", usage };
  }
  return { code: "non_zero_exit", usage };
}

export async function runWorker(options: RunWorkerOptions): Promise<void> {
  const { pool, executor, promptVersionOf, workerId, concurrency, signal, hooks = {} } = options;
  const config = options.config ?? loadEngineConfig();
  const db: Db = drizzle(pool, { schema });
  const inflight = new Set<Promise<void>>();

  /** Retries a database error while the lease holds: a reclaim would lose the code and the usage. */
  async function recordFailure(
    lease: Lease,
    failure: FailureResult,
    isLost: () => boolean,
  ): Promise<FailureOutcome> {
    for (let tries = 1; ; tries++) {
      try {
        return await commitFailure(db, lease, failure, config);
      } catch (error) {
        if (error instanceof LeaseLost || isLost() || tries >= MAX_FAILURE_COMMITS) throw error;
        await delay(config.pollMs * 2 ** tries, signal);
      }
    }
  }

  async function attempt(c: ClaimedTask): Promise<void> {
    const lease: Lease = {
      taskId: c.taskId,
      runId: c.runId,
      workerId,
      attemptNo: c.attemptNo,
    };
    const abort = new AbortController();
    let lost = false;
    const beat = setInterval(() => {
      heartbeat(db, lease, config).then(
        (alive) => {
          if (alive || lost) return;
          lost = true;
          abort.abort();
        },
        (error: unknown) =>
          log.warn("heartbeat_error", { runId: c.runId, taskKey: c.key, code: String(error) }),
      );
    }, config.heartbeatMs);
    let usage: Usage | null = null;
    let outcome: WorkerOutcome;
    try {
      const input = await buildInput(db, c);
      const inputHash = await taskInputHash(db, c.taskId, promptVersionOf);
      await hooks.beforeProvider?.(c);
      const output = await executor(input, abort.signal);
      await hooks.afterProvider?.(c);
      usage = salvageUsage(output.usage);
      if (lost) throw new LeaseLost(lease);
      await commitSuccess(
        db,
        lease,
        { payload: output.payload, usage: output.usage, inputHash },
        { afterCheckpoint: () => hooks.inCommit?.(c) },
        config,
      );
      outcome = "succeeded";
    } catch (error) {
      if (lost || error instanceof LeaseLost) {
        outcome = "lease_lost";
      } else {
        const failure = failureOf(error, usage);
        log.warn("attempt_failed", {
          runId: c.runId,
          taskKey: c.key,
          attemptNo: c.attemptNo,
          code: failure.code,
        });
        try {
          outcome = await recordFailure(
            lease,
            { errorCode: failure.code, usage: failure.usage, injected: failure.injected },
            () => lost,
          );
        } catch (commitError) {
          if (!(commitError instanceof LeaseLost)) {
            log.error("commit_failure_error", {
              runId: c.runId,
              taskKey: c.key,
              code: String(commitError),
            });
          }
          outcome = "lease_lost";
        }
      }
    } finally {
      clearInterval(beat);
    }
    await hooks.afterCommit?.(c, outcome);
  }

  async function allTerminal(runIds: readonly string[]): Promise<boolean> {
    const rows = await db
      .select({ endedAt: schema.runs.endedAt })
      .from(schema.runs)
      .where(inArray(schema.runs.id, [...runIds]));
    return rows.length === runIds.length && rows.every((r) => r.endedAt !== null);
  }

  let failures = 0;
  while (!signal.aborted) {
    try {
      const free = concurrency - inflight.size;
      const claimed = free > 0 ? await claim(db, workerId, free, config) : [];
      for (const c of claimed) {
        const running: Promise<void> = attempt(c)
          .catch((error: unknown) =>
            log.error("attempt_error", { runId: c.runId, taskKey: c.key, code: String(error) }),
          )
          .finally(() => inflight.delete(running));
        inflight.add(running);
      }
      if (
        options.untilRunTerminal &&
        inflight.size === 0 &&
        (await allTerminal(options.untilRunTerminal))
      )
        break;
      failures = 0;
    } catch (error) {
      failures++;
      // Drizzle puts the whole SQL text in the message and the Postgres error in the cause.
      log.warn("poll_error", { code: String((error as Error)?.cause ?? error) });
      if (failures >= MAX_POLL_FAILURES) {
        // The caller ends the pool next, so let running attempts commit first.
        await Promise.allSettled([...inflight]);
        throw error;
      }
      await delay(Math.min(config.pollMs * 2 ** failures, MAX_POLL_BACKOFF_MS), signal);
      continue;
    }
    await Promise.race([delay(config.pollMs, signal), ...inflight]);
  }
  await Promise.allSettled([...inflight]);
}
