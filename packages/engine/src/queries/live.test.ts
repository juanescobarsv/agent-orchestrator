import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../db/client";
import { checkpoints, runs, tasks } from "../db/schema";
import { appendEventTx } from "../events";
import { createRun } from "../runs";
import { materializeDag, PROMPT_VERSION, scenarioConfig } from "../testing/dag-scenario";
import { createTestDatabase, type TestDatabase } from "../testing/db-harness";
import { createStubExecutor } from "../testing/stub-executor";
import { runWorker } from "../worker";
import { getLiveRun, LIVE_EVENT_LIMIT } from "./live";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);

describe.skipIf(!hasDb)("getLiveRun", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
  });
  afterAll(async () => {
    await t?.close();
  });

  const newRun = () =>
    createRun(t.db, { template: "market-analysis", corpusVersion: "c1", provider: "replay" });
  const emit = (runId: string, n: number, taskId?: string) =>
    t.db.transaction(async (tx) => {
      for (let i = 0; i < n; i++) {
        await appendEventTx(tx, { runId, type: "run.pause_requested", taskId });
      }
    });

  it("returns null for an unknown run", async () => {
    expect(await getLiveRun(t.db, crypto.randomUUID(), 0)).toBeNull();
  });

  it("returns events above the cursor in order with the task key, plus a snapshot", async () => {
    const { runId, planTaskId } = await newRun();
    await emit(runId, 2, planTaskId);
    const all = await getLiveRun(t.db, runId, 0);
    expect(all?.events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(all?.events.at(-1)?.taskKey).toBe("plan");
    expect(all?.snapshot?.run.id).toBe(runId);
    const rest = await getLiveRun(t.db, runId, 1);
    expect(rest?.events.map((e) => e.seq)).toEqual([2, 3]);
  });

  it("returns no snapshot when nothing is new", async () => {
    const { runId } = await newRun();
    const live = await getLiveRun(t.db, runId, 1);
    expect(live).toEqual({ events: [], snapshot: null });
  });

  it("caps a batch at the limit", async () => {
    const { runId } = await newRun();
    await emit(runId, LIVE_EVENT_LIMIT + 5);
    const live = await getLiveRun(t.db, runId, 0);
    expect(live?.events).toHaveLength(LIVE_EVENT_LIMIT);
    expect(live?.events.at(-1)?.seq).toBe(LIVE_EVENT_LIMIT);
  }, 60_000);

  it("never returns a snapshot newer than its events", async () => {
    const { runId } = await newRun();
    // Ends the run between the first query (the events) and the ones after it (the snapshot).
    const endAfterFirstRead = <T extends Pick<Db, "select">>(target: T): T => {
      let reads = 0;
      return new Proxy(target, {
        get(db, prop) {
          const value: unknown = Reflect.get(db, prop);
          if (prop === "transaction") {
            return (fn: (tx: unknown) => unknown, cfg: unknown) =>
              (value as (f: unknown, c: unknown) => unknown).call(
                db,
                (tx: T) => fn(endAfterFirstRead(tx)),
                cfg,
              );
          }
          if (prop !== "select") return typeof value === "function" ? value.bind(db) : value;
          return (...args: unknown[]) => {
            const query = (value as (...a: unknown[]) => { from: (x: unknown) => unknown }).apply(
              db,
              args,
            );
            if (++reads !== 2) return query;
            const from = query.from.bind(query);
            query.from = (table) => ({
              where: async (condition: unknown) => {
                await t.db.transaction(async (tx) => {
                  await tx.update(runs).set({ status: "completed" }).where(eq(runs.id, runId));
                  await appendEventTx(tx, { runId, type: "run.completed" });
                });
                return (from(table) as { where: (c: unknown) => unknown }).where(condition);
              },
            });
            return query;
          };
        },
      });
    };
    const live = await getLiveRun(endAfterFirstRead(t.db), runId, 0);
    expect(live?.events.map((e) => e.type)).toEqual(["run.created"]);
    expect(live?.snapshot?.run.status).toBe("planning");
    const next = await getLiveRun(t.db, runId, 1);
    expect(next?.events.map((e) => e.type)).toEqual(["run.completed"]);
    expect(next?.snapshot?.run.status).toBe("completed");
  });

  it("never returns another run's events or task keys", async () => {
    const a = await newRun();
    const b = await newRun();
    await emit(a.runId, 2, a.planTaskId);
    await emit(b.runId, 4, b.planTaskId);
    const live = await getLiveRun(t.db, a.runId, 0);
    expect(live?.events).toHaveLength(3);
    expect(live?.snapshot?.run.id).toBe(a.runId);
    expect(live?.snapshot?.tasks).toHaveLength(1);
  });

  it("completes a run through repeated aborted drains with one checkpoint per task", async () => {
    const { run } = await materializeDag(t.db, [
      { key: "r1", role: "researcher", dependsOn: [] },
      { key: "c1", role: "critic", dependsOn: ["r1"] },
      { key: "r2", role: "researcher", dependsOn: ["c1"] },
      { key: "c2", role: "critic", dependsOn: ["r2"] },
    ]);
    const executor = createStubExecutor({ delayMs: 20 });
    let drains = 0;
    for (; drains < 10; drains++) {
      const stop = new AbortController();
      await runWorker({
        pool: t.pool,
        executor,
        promptVersionOf: PROMPT_VERSION,
        workerId: `drain-${drains}`,
        concurrency: 2,
        signal: stop.signal,
        config: { ...scenarioConfig, pollMs: 20 },
        untilRunTerminal: [run.id],
        hooks: { afterCommit: () => stop.abort() },
      });
      const [row] = await t.db.select().from(runs).where(eq(runs.id, run.id));
      if (row?.endedAt) break;
    }
    const [done] = await t.db.select().from(runs).where(eq(runs.id, run.id));
    expect(done?.status).toBe("completed");
    expect(drains).toBeGreaterThan(1);
    const cps = await t.db
      .select({ taskId: checkpoints.taskId, version: checkpoints.version })
      .from(checkpoints)
      .innerJoin(tasks, eq(tasks.id, checkpoints.taskId))
      .where(eq(tasks.runId, run.id));
    expect(cps).toHaveLength(4);
    expect(new Set(cps.map((c) => `${c.taskId}:${c.version}`)).size).toBe(4);
  }, 30_000);
});
