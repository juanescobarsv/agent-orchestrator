import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ExecutorError,
  parseEnv,
  type Plan,
  type PlanTask,
  type TaskExecutor,
} from "@orchestrator/shared";
import { engineConfigFrom } from "./config";
import { createDailyGuard } from "./daily-budget";
import { createDb } from "./db/client";
import { attempts, checkpoints, documents, events, runs, taskDeps, tasks } from "./db/schema";
import { editCheckpoint } from "./edit";
import { auditInputHashes } from "./input-hash";
import { pauseRun, resumeRun } from "./pause";
import { getRunSnapshot } from "./queries/run-detail";
import { createRun } from "./runs";
import { PROMPT_VERSION } from "./testing/dag-scenario";
import { createTestDatabase, type TestDatabase } from "./testing/db-harness";
import { insertRun, insertTask } from "./testing/factories";
import { createStubExecutor } from "./testing/stub-executor";
import { runWorker, type WorkerHooks } from "./worker";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);
const config = engineConfigFrom(parseEnv({}), {
  leaseMs: 30_000,
  heartbeatMs: 200,
  pollMs: 30,
  backoffMs: [50],
  backoffJitter: 0,
  maxAttempts: 2,
});
const TAGS = ["s1", "s2", "s3", "s4", "s5"];

function marketShapedPlan(source: Plan["source"]): Plan {
  const task = (
    key: string,
    role: PlanTask["role"],
    dependsOn: string[],
    scopeTags: string[] = [],
    tokenBudget = 10_000,
  ): PlanTask => ({ key, role, objective: key, scopeTags, dependsOn, tokenBudget });
  const analyses = [
    ["analysis-1", [1, 2]],
    ["analysis-2", [3, 4]],
    ["analysis-3", [5, 1]],
  ] as const;
  return {
    source,
    tasks: [
      task("plan", "lead", []),
      ...TAGS.map((tag, i) => task(`research-${i + 1}`, "researcher", ["plan"], [tag])),
      ...TAGS.map((tag, i) => task(`critic-${i + 1}`, "critic", [`research-${i + 1}`], [tag])),
      ...analyses.map(([key, segs]) =>
        task(
          key,
          "analyst",
          segs.flatMap((s) => [`critic-${s}`, `research-${s}`]),
          segs.map((s) => TAGS[s - 1] as string),
        ),
      ),
      task(
        "synthesis",
        "synthesizer",
        analyses.map(([key]) => key),
      ),
    ],
  };
}

function maxOverlap(rows: { startedAt: Date; endedAt: Date | null }[]): number {
  return Math.max(
    ...rows.map(
      (a) =>
        rows.filter((b) => b.startedAt < (a.endedAt as Date) && a.startedAt < (b.endedAt as Date))
          .length,
    ),
  );
}

describe.skipIf(!hasDb)("worker", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase({ max: 30 });
  });
  beforeEach(async () => {
    await t.db.delete(runs);
    await t.db.delete(documents);
    await t.db.insert(documents).values(
      TAGS.map((tag, i) => ({
        corpusVersion: "test-corpus",
        id: `d${i}`,
        template: "market-analysis",
        title: tag,
        kind: "article",
        tags: [tag],
      })),
    );
  });
  afterAll(async () => {
    await t?.close();
  });

  const newRun = async () =>
    createRun(
      t.db,
      { template: "market-analysis", corpusVersion: "test-corpus", provider: "fake" },
      config,
    );
  const work = (executor: TaskExecutor, over: Partial<Parameters<typeof runWorker>[0]> = {}) =>
    runWorker({
      pool: t.pool,
      executor,
      workerId: "w1",
      concurrency: 4,
      signal: new AbortController().signal,
      promptVersionOf: PROMPT_VERSION,
      config,
      ...over,
    });
  const attemptRows = (runId: string) =>
    t.db.select().from(attempts).where(eq(attempts.runId, runId));

  it.each([
    [4, 500],
    [1, 100],
  ])(
    "concurrency %i runs the 15-task plan to completed with the expected overlap",
    async (n, delayMs) => {
      const { runId } = await newRun();
      const executor = createStubExecutor({ plan: marketShapedPlan("fallback"), delayMs });
      await work(executor, { concurrency: n, untilRunTerminal: [runId] });

      const rows = await attemptRows(runId);
      const [run] = await t.db.select().from(runs).where(eq(runs.id, runId));
      expect(run?.status).toBe("completed");
      const taskRows = await t.db.select().from(tasks).where(eq(tasks.runId, runId));
      expect(taskRows).toHaveLength(15);
      expect(taskRows.every((r) => r.status === "succeeded")).toBe(true);
      expect(rows.filter((r) => r.status === "succeeded")).toHaveLength(15);
      if (n === 1) expect(maxOverlap(rows)).toBe(1);
      else expect(maxOverlap(rows)).toBeGreaterThanOrEqual(4);
      expect((await getRunSnapshot(t.db, runId))?.run.planSource).toBe("fallback");
    },
  );

  it("stores the input hash the audit recomputes, through a retry and an edit", async () => {
    const { runId } = await newRun();
    const inner = createStubExecutor({
      plan: marketShapedPlan("model"),
      fail: ({ task }) =>
        task.key === "critic-2" && task.attemptNo === 1 ? new ExecutorError("timeout") : undefined,
    });
    const first = new AbortController();
    await work(inner, {
      concurrency: 1,
      signal: first.signal,
      hooks: { afterCommit: (c) => void (c.key === "analysis-1" && first.abort()) },
    });
    expect(await auditInputHashes(t.db, runId, PROMPT_VERSION)).toEqual([]);

    await pauseRun(t.db, runId);
    await editCheckpoint(t.db, {
      runId,
      taskKey: "research-1",
      baseVersion: 1,
      payload: {
        claims: [
          {
            id: "c1",
            text: "edited",
            citations: [{ documentId: "d1", passageId: "p1", quote: "q" }],
            provenance: "agent",
          },
        ],
        dropped: [],
      },
    });
    await resumeRun(t.db, runId);
    await work(inner, { untilRunTerminal: [runId] });

    const rows = await t.db.select().from(tasks).where(eq(tasks.runId, runId));
    expect(rows.filter((r) => r.status === "succeeded")).toHaveLength(15);
    const done = await attemptRows(runId);
    const critic = rows.find((r) => r.key === "critic-2");
    expect(done.filter((a) => a.taskId === critic?.id)).toHaveLength(2);
    expect(await auditInputHashes(t.db, runId, PROMPT_VERSION)).toEqual([]);
    expect(await auditInputHashes(t.db, runId, () => "other-version")).toHaveLength(15);
  });

  it("finishes the run after Postgres drops every connection", async () => {
    const { runId } = await newRun();
    const admin = createDb(process.env.DATABASE_URL_TEST as string, { max: 1 });
    let dropped = 0;
    try {
      await work(createStubExecutor({ plan: marketShapedPlan("model"), delayMs: 50 }), {
        untilRunTerminal: [runId],
        config: { ...config, leaseMs: 1_000, maxAttempts: 5 },
        hooks: {
          afterCommit: async (c) => {
            if (c.key !== "critic-1" || dropped > 0) return;
            const { rowCount } = await admin.pool.query(
              "select pg_terminate_backend(pid) from pg_stat_activity where datname = $1",
              [t.name],
            );
            dropped = rowCount ?? 0;
          },
        },
      });
    } finally {
      await admin.pool.end();
    }
    expect(dropped).toBeGreaterThan(0);
    const [run] = await t.db.select().from(runs).where(eq(runs.id, runId));
    expect(run?.status).toBe("completed");
  });

  /** A pool whose first `failures` claims fail the way a restarting Postgres fails them. */
  function flakyPool(failures: number) {
    let failed = 0;
    const pool = new Proxy(t.pool, {
      get(target, prop) {
        const value: unknown = Reflect.get(target, prop);
        if (typeof value !== "function") return value;
        if (prop !== "connect" && prop !== "query") return value.bind(target);
        return (...args: unknown[]) => {
          if (failed >= failures) return value.apply(target, args);
          failed++;
          return Promise.reject(Object.assign(new Error("shutting down"), { code: "57P01" }));
        };
      },
    });
    return { pool, failed: () => failed };
  }

  it("keeps polling after failed claims", async () => {
    const { runId } = await newRun();
    const flaky = flakyPool(3);
    await work(createStubExecutor({ plan: marketShapedPlan("model") }), {
      pool: flaky.pool,
      untilRunTerminal: [runId],
    });
    expect(flaky.failed()).toBe(3);
    const [run] = await t.db.select().from(runs).where(eq(runs.id, runId));
    expect(run?.status).toBe("completed");
  });

  it("gives up with the error when claims never succeed", async () => {
    const flaky = flakyPool(Number.POSITIVE_INFINITY);
    await expect(
      work(createStubExecutor({}), { pool: flaky.pool, config: { ...config, pollMs: 1 } }),
    ).rejects.toThrow();
    expect(flaky.failed()).toBeGreaterThan(5);
  });

  it("materializes a plan in the commit: researchers ready, the rest blocked, run running", async () => {
    const { runId } = await newRun();
    const stop = new AbortController();
    // One slot: with more, a poll tick during the plan attempt claims the researchers the commit
    // just made ready, and the snapshot below sees them already done.
    await work(createStubExecutor({ plan: marketShapedPlan("model") }), {
      concurrency: 1,
      signal: stop.signal,
      hooks: { afterCommit: () => stop.abort() },
    });
    const byStatus = (status: string) =>
      t.db
        .select({ key: tasks.key })
        .from(tasks)
        .where(sql`${tasks.runId} = ${runId} and ${tasks.status} = ${status}`);
    expect((await byStatus("ready")).map((r) => r.key).sort()).toEqual(
      TAGS.map((_, i) => `research-${i + 1}`),
    );
    expect(await byStatus("blocked")).toHaveLength(9);
    expect(await t.db.select().from(taskDeps).where(eq(taskDeps.runId, runId))).toHaveLength(
      5 + 5 + 3 * 4 + 3,
    );
    const [run] = await t.db.select().from(runs).where(eq(runs.id, runId));
    expect(run?.status).toBe("running");
    const planEvents = await t.db.select().from(events).where(eq(events.type, "plan.created"));
    expect(planEvents.map((e) => e.payload)).toEqual([{ source: "model", tasks: 15 }]);
  });

  it("tells a task which researcher each upstream critic reviewed", async () => {
    const { runId } = await newRun();
    const seen = new Map<string, Record<string, string | undefined>>();
    const inner = createStubExecutor({ plan: marketShapedPlan("model") });
    await work(
      (input, signal) => {
        seen.set(
          input.task.key,
          Object.fromEntries(
            input.deps.filter((d) => d.role === "critic").map((d) => [d.key, d.reviews]),
          ),
        );
        return inner(input, signal);
      },
      { untilRunTerminal: [runId] },
    );
    expect(seen.get("analysis-3")).toEqual({ "critic-1": "research-1", "critic-5": "research-5" });
  });

  it("ends the attempt invalid_output for an invalid plan and inserts no tasks", async () => {
    const { runId } = await newRun();
    const bad: Plan = { source: "model", tasks: marketShapedPlan("model").tasks.slice(0, 7) };
    const stop = new AbortController();
    await work(createStubExecutor({ plan: bad }), {
      signal: stop.signal,
      hooks: { afterCommit: () => stop.abort() },
    });
    const [first] = await attemptRows(runId);
    expect(first?.status).toBe("failed");
    expect(first?.errorCode).toBe("invalid_output");
    expect(await t.db.select().from(tasks).where(eq(tasks.runId, runId))).toHaveLength(1);
    expect(await t.db.select().from(checkpoints)).toHaveLength(0);
  });

  it("only the task keyed plan may materialize a plan: a non-plan lead adds no tasks", async () => {
    const { runId } = await newRun();
    const base = marketShapedPlan("model");
    const withLead: Plan = {
      ...base,
      tasks: [
        ...base.tasks.map((x) =>
          x.key === "synthesis" ? { ...x, dependsOn: [...x.dependsOn, "extra-lead"] } : x,
        ),
        {
          key: "extra-lead",
          role: "lead",
          objective: "extra",
          scopeTags: [],
          dependsOn: ["plan"],
          tokenBudget: 10_000,
        },
      ],
    };
    await work(createStubExecutor({ plan: withLead }), { untilRunTerminal: [runId] });
    const taskRows = await t.db.select().from(tasks).where(eq(tasks.runId, runId));
    expect(taskRows).toHaveLength(withLead.tasks.length);
    const extra = taskRows.find((r) => r.key === "extra-lead");
    expect(extra?.status).toBe("succeeded");
    const [run] = await t.db.select().from(runs).where(eq(runs.id, runId));
    expect(run?.status).toBe("completed");
  });

  it("records an executor error with invalid usage: keeps the code, zero-clamps the usage", async () => {
    const run = await insertRun(t.db);
    await insertTask(t.db, run.id, { key: "r1", maxAttempts: 2 });
    const stop = new AbortController();
    const bad = { inputTokens: -5, outputTokens: 3, cachedTokens: 0, costUsd: 0, model: "m" };
    await work(createStubExecutor({ fail: () => new ExecutorError("timeout", bad) }), {
      signal: stop.signal,
      hooks: { afterCommit: () => stop.abort() },
    });
    const [first] = await attemptRows(run.id);
    expect(first).toMatchObject({ status: "failed", errorCode: "timeout", inputTokens: 0 });
  });

  it("keeps the token counts when a success reports only an invalid cost", async () => {
    const run = await insertRun(t.db);
    await insertTask(t.db, run.id, { key: "r1", maxAttempts: 1 });
    const stop = new AbortController();
    await work(createStubExecutor({ usage: { costUsd: Number.NaN } }), {
      signal: stop.signal,
      hooks: { afterCommit: () => stop.abort() },
    });
    const [first] = await attemptRows(run.id);
    expect(first).toMatchObject({
      status: "failed",
      errorCode: "invalid_output",
      inputTokens: 100,
    });
  });

  it("a false heartbeat aborts the attempt's signal and nothing is committed", async () => {
    const run = await insertRun(t.db);
    const task = await insertTask(t.db, run.id, { key: "r1" });
    const stop = new AbortController();
    let seen: AbortSignal | undefined;
    const inner = createStubExecutor({ delayMs: 5_000 });
    const hooks: WorkerHooks = {
      beforeProvider: async () => {
        await t.db.update(tasks).set({ leaseOwner: "thief" }).where(eq(tasks.id, task.id));
      },
      afterCommit: () => stop.abort(),
    };
    await work(
      (input, signal) => {
        seen = signal;
        return inner(input, signal);
      },
      { signal: stop.signal, hooks },
    );
    expect(seen?.aborted).toBe(true);
    expect(await t.db.select().from(checkpoints)).toHaveLength(0);
    const [row] = await t.db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(row?.status).toBe("running");
  });

  it("commits an executor failure with its code and usage, and calls the hooks in order", async () => {
    const run = await insertRun(t.db);
    const task = await insertTask(t.db, run.id, { key: "r1", maxAttempts: 2 });
    const stop = new AbortController();
    const order: string[] = [];
    const usage = { inputTokens: 7, outputTokens: 3, cachedTokens: 0, costUsd: 0.01, model: "m" };
    await work(createStubExecutor({ fail: () => new ExecutorError("timeout", usage) }), {
      signal: stop.signal,
      hooks: {
        beforeProvider: () => void order.push("before"),
        afterProvider: () => void order.push("after"),
        inCommit: () => void order.push("in"),
        afterCommit: (_c, outcome) => {
          order.push(`commit:${outcome}`);
          stop.abort();
        },
      },
    });
    expect(order).toEqual(["before", "commit:retry"]);
    const [first] = await attemptRows(run.id);
    expect(first).toMatchObject({ status: "failed", errorCode: "timeout", inputTokens: 7 });
    const [row] = await t.db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(row?.status).toBe("ready");
  });

  it("keeps a non-retryable failure when its first commit hits a database error", async () => {
    const run = await insertRun(t.db);
    const task = await insertTask(t.db, run.id, { key: "r1", maxAttempts: 3 });
    const stop = new AbortController();
    let armed = false;
    let failed = 0;
    const pool = new Proxy(t.pool, {
      get(target, prop) {
        const value: unknown = Reflect.get(target, prop);
        if (typeof value !== "function") return value;
        if (prop !== "connect") return value.bind(target);
        return (...args: unknown[]) => {
          if (!armed) return value.apply(target, args);
          armed = false;
          failed++;
          return Promise.reject(Object.assign(new Error("shutting down"), { code: "57P01" }));
        };
      },
    });
    const usage = { inputTokens: 900, outputTokens: 300, cachedTokens: 0, costUsd: 1, model: "m" };
    let outcome: string | undefined;
    await work(
      async () => {
        armed = true;
        throw new ExecutorError("budget_exceeded", usage);
      },
      {
        pool,
        concurrency: 1,
        signal: stop.signal,
        hooks: {
          afterCommit: (_c, o) => {
            outcome = o;
            stop.abort();
          },
        },
      },
    );
    expect(failed).toBe(1);
    expect(outcome).toBe("budget_stopped");
    const [row] = await t.db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(row?.status).toBe("budget_stopped");
    expect(await attemptRows(run.id)).toMatchObject([
      { status: "budget_stopped", inputTokens: 900, outputTokens: 300 },
    ]);
  });

  it("calls every hook around a successful attempt", async () => {
    const run = await insertRun(t.db);
    await insertTask(t.db, run.id, { key: "r1" });
    const stop = new AbortController();
    const order: string[] = [];
    await work(createStubExecutor({}), {
      signal: stop.signal,
      hooks: {
        beforeProvider: () => void order.push("before"),
        afterProvider: () => void order.push("after"),
        inCommit: () => void order.push("in"),
        afterCommit: (_c, outcome) => {
          order.push(`commit:${outcome}`);
          stop.abort();
        },
      },
    });
    expect(order).toEqual(["before", "after", "in", "commit:succeeded"]);
  });

  it("two workers finish 3 concurrent runs with one succeeded attempt per task", async () => {
    const ids = [(await newRun()).runId, (await newRun()).runId, (await newRun()).runId];
    const executor = createStubExecutor({ plan: marketShapedPlan("model"), delayMs: 100 });
    await Promise.all(
      ["w1", "w2"].map((workerId) => work(executor, { workerId, untilRunTerminal: ids })),
    );
    for (const id of ids) {
      const [run] = await t.db.select().from(runs).where(eq(runs.id, id));
      expect(run?.status).toBe("completed");
      const taskRows = await t.db.select().from(tasks).where(eq(tasks.runId, id));
      expect(taskRows).toHaveLength(15);
      const done = await attemptRows(id);
      for (const row of taskRows) {
        expect(done.filter((a) => a.taskId === row.id && a.status === "succeeded")).toHaveLength(1);
      }
    }
    const used = await t.db.select().from(attempts).orderBy(asc(attempts.startedAt));
    expect(new Set(used.map((a) => a.workerId)).size).toBe(2);
  });
});

describe.skipIf(!hasDb)("daily guard", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase({ max: 25 });
  });
  afterAll(async () => {
    await t?.close();
  });

  it("20 parallel reserves at limit 5 let exactly 5 pass, and the eval bucket is separate", async () => {
    const live = createDailyGuard(t.db, "app", 5);
    const passed = await Promise.all(Array.from({ length: 20 }, () => live.reserve()));
    expect(passed.filter(Boolean)).toHaveLength(5);
    const evalGuard = createDailyGuard(t.db, "eval", 5);
    expect(
      (await Promise.all(Array.from({ length: 20 }, () => evalGuard.reserve()))).filter(Boolean),
    ).toHaveLength(5);
    expect(await createDailyGuard(t.db, "app", 0).reserve()).toBe(false);
  });
});
