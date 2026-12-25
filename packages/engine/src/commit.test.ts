import { and, asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseEnv, type ErrorCode, type Usage } from "@orchestrator/shared";
import { commitFailure, commitSuccess, LeaseLost, type Lease } from "./commit";
import { engineConfigFrom } from "./config";
import { attempts, checkpoints, events, runs, taskDeps, tasks } from "./db/schema";
import { promote } from "./promote";
import { claim, type ClaimedTask } from "./queue";
import { createTestDatabase, type TestDatabase } from "./testing/db-harness";
import { insertRun, insertTask } from "./testing/factories";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);
const config = engineConfigFrom(parseEnv({}), { leaseMs: 60_000, backoffJitter: 0 });

const usage: Usage = {
  inputTokens: 500,
  outputTokens: 300,
  cachedTokens: 0,
  costUsd: 0.01,
  model: "m",
};
const finding = {
  claims: [
    {
      id: "c1",
      text: "claim",
      citations: [{ documentId: "d", passageId: "p", quote: "q" }],
      provenance: "agent",
    },
  ],
  dropped: [],
};
const result = (inputHash = "h") => ({ payload: finding, usage, inputHash });

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value;
}

describe.skipIf(!hasDb)("commit", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase({ max: 10 });
  });
  beforeEach(async () => {
    await t.db.delete(runs);
  });
  afterAll(async () => {
    await t?.close();
  });

  const lease = (c: ClaimedTask, workerId = "w1"): Lease => ({
    taskId: c.taskId,
    runId: c.runId,
    workerId,
    attemptNo: c.attemptNo,
  });
  const claimOne = async (workerId = "w1") => must((await claim(t.db, workerId, 1, config))[0]);
  const runRow = async (id: string) =>
    must((await t.db.select().from(runs).where(eq(runs.id, id)))[0]);
  const taskRow = async (id: string) =>
    must((await t.db.select().from(tasks).where(eq(tasks.id, id)))[0]);
  const evs = (runId: string, type?: string) =>
    t.db
      .select()
      .from(events)
      .where(type ? and(eq(events.runId, runId), eq(events.type, type)) : eq(events.runId, runId))
      .orderBy(asc(events.seq));
  const counts = async () => {
    const n = async (table: typeof checkpoints | typeof attempts | typeof events) =>
      Number((await t.db.execute(sql`select count(*) as n from ${table}`)).rows[0]?.n ?? 0);
    return [await n(checkpoints), await n(attempts), await n(events)];
  };
  const dep = (runId: string, task: string, on: string) =>
    t.db.insert(taskDeps).values({ runId, taskId: task, dependsOnTaskId: on });
  const running = () => insertRun(t.db, { status: "running" });

  it("commits success in one step: checkpoint, attempt usage, counters, promotion, event", async () => {
    const run = await running();
    const a = await insertTask(t.db, run.id, { key: "a", tokenBudget: 1_000 });
    const b = await insertTask(t.db, run.id, { key: "b", status: "blocked" });
    await dep(run.id, b.id, a.id);
    const c = await claimOne();
    const { version } = await commitSuccess(t.db, lease(c), result("in-hash"));
    expect(version).toBe(1);
    const [cp] = await t.db.select().from(checkpoints).where(eq(checkpoints.taskId, a.id));
    expect(cp).toMatchObject({ kind: "agent_output", author: "researcher", inputHash: "in-hash" });
    expect(await taskRow(a.id)).toMatchObject({ status: "succeeded", currentCheckpointId: cp?.id });
    expect((await taskRow(b.id)).status).toBe("ready");
    const [att] = await t.db.select().from(attempts).where(eq(attempts.taskId, a.id));
    expect(att).toMatchObject({
      status: "succeeded",
      inputTokens: 500,
      outputTokens: 300,
      provider: "fake",
    });
    expect(await runRow(run.id)).toMatchObject({
      tokensUsed: 800,
      tokensReserved: 0,
      status: "running",
    });
    expect((await evs(run.id)).map((e) => e.type)).toEqual(["task.claimed", "checkpoint.written"]);
  });

  it("rejects a payload that fails the role schema and changes nothing", async () => {
    const run = await running();
    await insertTask(t.db, run.id);
    const c = await claimOne();
    const before = await counts();
    await expect(
      commitSuccess(t.db, lease(c), { payload: { nope: 1 }, usage, inputHash: "h" }),
    ).rejects.toThrow();
    expect(await counts()).toEqual(before);
    expect((await taskRow(c.taskId)).status).toBe("running");
  });

  it("a late worker gets LeaseLost after reclaim and a new claim; a repeat commit writes one checkpoint", async () => {
    const run = await running();
    const task = await insertTask(t.db, run.id);
    const first = await claimOne("w1");
    await t.db
      .update(tasks)
      .set({ leaseExpiresAt: sql`now() - interval '1 second'` })
      .where(eq(tasks.id, task.id));
    expect(await claim(t.db, "w2", 1, config)).toEqual([]);
    await t.db
      .update(tasks)
      .set({ runAfter: sql`now()` })
      .where(eq(tasks.id, task.id));
    const second = await claimOne("w2");
    expect(second.attemptNo).toBe(2);
    const before = await counts();
    await expect(commitSuccess(t.db, lease(first, "w1"), result())).rejects.toBeInstanceOf(
      LeaseLost,
    );
    await expect(
      commitFailure(t.db, lease(first, "w1"), { errorCode: "timeout" }, config),
    ).rejects.toBeInstanceOf(LeaseLost);
    expect(await counts()).toEqual(before);
    await commitSuccess(t.db, lease(second, "w2"), result());
    await expect(commitSuccess(t.db, lease(second, "w2"), result())).rejects.toBeInstanceOf(
      LeaseLost,
    );
    const cps = await t.db.select().from(checkpoints).where(eq(checkpoints.taskId, task.id));
    expect(cps).toHaveLength(1);
  });

  it("rolls back everything when a fault follows the checkpoint insert", async () => {
    const run = await running();
    await insertTask(t.db, run.id);
    const c = await claimOne();
    const before = await counts();
    const reserved = (await runRow(run.id)).tokensReserved;
    await expect(
      commitSuccess(t.db, lease(c), result(), {
        afterCheckpoint: () => {
          throw new Error("injected");
        },
      }),
    ).rejects.toThrow("injected");
    expect(await counts()).toEqual(before);
    const [att] = await t.db.select().from(attempts).where(eq(attempts.taskId, c.taskId));
    expect(att?.status).toBe("running");
    expect(await runRow(run.id)).toMatchObject({ tokensUsed: 0, tokensReserved: reserved });
    expect((await taskRow(c.taskId)).status).toBe("running");
  });

  describe("commitFailure", () => {
    it("retries with backoff while attempts remain, then fails and skips only the downstream branch", async () => {
      const run = await running();
      const root = await insertTask(t.db, run.id, { key: "root", status: "succeeded" });
      const a = await insertTask(t.db, run.id, { key: "a", maxAttempts: 2 });
      const b = await insertTask(t.db, run.id, { key: "b", status: "blocked" });
      const c3 = await insertTask(t.db, run.id, { key: "c", status: "blocked" });
      const other = await insertTask(t.db, run.id, { key: "other", status: "blocked" });
      await dep(run.id, a.id, root.id);
      await dep(run.id, b.id, a.id);
      await dep(run.id, c3.id, b.id);
      await dep(run.id, other.id, root.id);
      await t.db.insert(checkpoints).values({
        taskId: root.id,
        version: 1,
        kind: "agent_output",
        author: "researcher",
        payload: finding,
        payloadHash: "x",
      });

      const first = await claimOne();
      const failedAfter = Date.now();
      expect(
        await commitFailure(
          t.db,
          lease(first),
          { errorCode: "timeout", usage, injected: true },
          config,
          () => 0.5,
        ),
      ).toBe("retry");
      const retried = await taskRow(a.id);
      expect(retried.status).toBe("ready");
      expect(retried.runAfter.getTime()).toBeGreaterThan(failedAfter + 1_000);
      const [att] = await t.db
        .select()
        .from(attempts)
        .where(and(eq(attempts.taskId, a.id), eq(attempts.attemptNo, 1)));
      expect(att).toMatchObject({ status: "failed", errorCode: "timeout", inputTokens: 500 });
      const [failedEv] = await evs(run.id, "attempt.failed");
      expect(failedEv?.payload).toMatchObject({
        retry: true,
        errorCode: "timeout",
        injected: true,
        backoffMs: 2_000,
      });

      await t.db
        .update(tasks)
        .set({ runAfter: sql`now()` })
        .where(eq(tasks.id, a.id));
      const second = await claimOne();
      expect(await commitFailure(t.db, lease(second), { errorCode: "timeout" }, config)).toBe(
        "failed",
      );
      expect((await taskRow(a.id)).status).toBe("failed");
      expect((await taskRow(b.id)).status).toBe("skipped");
      expect((await taskRow(c3.id)).status).toBe("skipped");
      expect((await taskRow(other.id)).status).toBe("blocked");
      const skipped = await evs(run.id, "task.skipped");
      expect(skipped.map((e) => (e.payload as { key: string }).key)).toEqual(["b", "c"]);
      expect(
        await t.db.select().from(checkpoints).where(eq(checkpoints.taskId, root.id)),
      ).toHaveLength(1);
    });

    it.each(["replay_miss", "daily_limit"] as ErrorCode[])(
      "never retries %s",
      async (errorCode) => {
        const run = await running();
        const task = await insertTask(t.db, run.id);
        const c = await claimOne();
        expect(await commitFailure(t.db, lease(c), { errorCode }, config)).toBe("failed");
        expect((await taskRow(task.id)).status).toBe("failed");
        expect((await runRow(run.id)).status).toBe("failed");
      },
    );

    it("budget_exceeded stops the task, skips dependents, does not retry and ends the run budget_stopped", async () => {
      const run = await running();
      const a = await insertTask(t.db, run.id, { key: "a", tokenBudget: 1_000 });
      const b = await insertTask(t.db, run.id, { key: "b", status: "blocked" });
      await dep(run.id, b.id, a.id);
      const c = await claimOne();
      const over = { ...usage, inputTokens: 900, outputTokens: 400 };
      expect(
        await commitFailure(t.db, lease(c), { errorCode: "budget_exceeded", usage: over }, config),
      ).toBe("budget_stopped");
      expect((await taskRow(a.id)).status).toBe("budget_stopped");
      expect((await taskRow(b.id)).status).toBe("skipped");
      const [att] = await t.db.select().from(attempts).where(eq(attempts.taskId, a.id));
      expect(att).toMatchObject({ status: "budget_stopped", errorCode: "budget_exceeded" });
      const [stop] = await evs(run.id, "budget.stopped");
      expect(stop?.payload).toMatchObject({ scope: "task", key: "a", tokensUsed: 1_300 });
      expect(await runRow(run.id)).toMatchObject({ status: "budget_stopped", tokensReserved: 0 });
      expect(await evs(run.id, "run.completed")).toHaveLength(1);
    });
  });

  describe("run budget", () => {
    const seedRun = async (tokenBudget: number) => {
      const run = await insertRun(t.db, { status: "running", tokenBudget });
      for (let i = 1; i <= 6; i++)
        await insertTask(t.db, run.id, { key: `t${i}`, tokenBudget: 1_000 });
      const t6 = must(
        (
          await t.db
            .select()
            .from(tasks)
            .where(and(eq(tasks.runId, run.id), eq(tasks.key, "t6")))
        )[0],
      );
      const last = await insertTask(t.db, run.id, {
        key: "t7",
        status: "blocked",
        tokenBudget: 1_000,
      });
      await dep(run.id, last.id, t6.id);
      return run;
    };
    const drive = async (runId: string) => {
      for (let guard = 0; guard < 20; guard++) {
        const c = (await claim(t.db, "w1", 1, config))[0];
        if (!c) return;
        await commitSuccess(t.db, lease(c), result());
        const r = await runRow(runId);
        expect(r.tokensUsed + r.tokensReserved).toBeLessThanOrEqual(r.tokenBudget);
      }
    };

    it("stops at 50% of a baseline run's tokens without claiming afterwards", async () => {
      const baseline = await seedRun(1_000_000);
      await drive(baseline.id);
      const full = await runRow(baseline.id);
      expect(full).toMatchObject({ status: "completed", tokensUsed: 7 * 800 });

      const half = await seedRun(Math.floor(full.tokensUsed / 2));
      await drive(half.id);
      const stopped = await runRow(half.id);
      expect(stopped.status).toBe("budget_stopped");
      expect(stopped.tokensUsed - stopped.tokenBudget).toBeLessThanOrEqual(stopped.tokensReserved);
      const all = await evs(half.id);
      const stopAt = all.findIndex((e) => e.type === "budget.stopped");
      expect(stopAt).toBeGreaterThan(0);
      expect(all.slice(stopAt).filter((e) => e.type === "task.claimed")).toHaveLength(0);
      expect(all.filter((e) => e.type === "task.claimed").length).toBeLessThan(7);
      expect(all.filter((e) => e.type === "run.completed")).toHaveLength(1);
      const remaining = await t.db.select().from(tasks).where(eq(tasks.runId, half.id));
      expect(remaining.filter((r) => r.status === "skipped").length).toBeGreaterThan(0);
      expect(remaining.some((r) => r.status === "blocked" || r.status === "ready")).toBe(false);
      const kept = await t.db.select().from(checkpoints);
      expect(kept.length).toBe(remaining.filter((r) => r.status === "succeeded").length + 7);
    }, 30_000);

    it("accepts a commit that lands after the stop and ends the run then", async () => {
      const run = await insertRun(t.db, { status: "running", tokenBudget: 1_500 });
      await insertTask(t.db, run.id, { key: "a", tokenBudget: 1_000 });
      await insertTask(t.db, run.id, { key: "b", tokenBudget: 1_000 });
      const first = await claimOne();
      expect(await claim(t.db, "w2", 1, config)).toEqual([]);
      await t.db.update(runs).set({ tokenBudget: 800 }).where(eq(runs.id, run.id));
      await t.db.update(runs).set({ tokensReserved: 0 }).where(eq(runs.id, run.id));
      expect(await claim(t.db, "w2", 1, config)).toEqual([]);
      expect((await runRow(run.id)).status).toBe("budget_stopped");
      expect(await evs(run.id, "run.completed")).toHaveLength(0);
      await commitSuccess(t.db, lease(first), result());
      expect((await runRow(run.id)).endedAt).not.toBeNull();
      expect(await evs(run.id, "run.completed")).toHaveLength(1);
    });
  });

  describe("in-flight work after a run budget stop", () => {
    const expireLease = (taskId: string) =>
      t.db
        .update(tasks)
        .set({ leaseExpiresAt: sql`now() - interval '1 second'` })
        .where(eq(tasks.id, taskId));
    const stopped = async () => {
      const run = await running();
      const a = await insertTask(t.db, run.id, { key: "a", maxAttempts: 3 });
      const first = await claimOne();
      await t.db.update(runs).set({ status: "budget_stopped" }).where(eq(runs.id, run.id));
      return { run, a, first };
    };

    it("does not retry a retryable failure and ends the run once", async () => {
      const { run, a, first } = await stopped();
      expect(await commitFailure(t.db, lease(first), { errorCode: "timeout" }, config)).toBe(
        "failed",
      );
      expect((await taskRow(a.id)).status).toBe("failed");
      expect((await runRow(run.id)).endedAt).not.toBeNull();
      expect(await evs(run.id, "run.completed")).toHaveLength(1);
    });

    it("reclaims a crashed worker's expired lease without a retry and ends the run once", async () => {
      const { run, a } = await stopped();
      await expireLease(a.id);
      expect(await claim(t.db, "w2", 1, config)).toEqual([]);
      expect((await taskRow(a.id)).status).toBe("failed");
      expect((await runRow(run.id)).endedAt).not.toBeNull();
      expect(await evs(run.id, "run.completed")).toHaveLength(1);
    });

    it("ends failed when an in-flight attempt fails and budget_stopped when it succeeds", async () => {
      const failing = await stopped();
      await commitFailure(t.db, lease(failing.first), { errorCode: "timeout" }, config);
      expect((await runRow(failing.run.id)).status).toBe("failed");

      const succeeding = await stopped();
      await commitSuccess(t.db, lease(succeeding.first), result());
      expect((await runRow(succeeding.run.id)).status).toBe("budget_stopped");
    });
  });

  describe("expired lease", () => {
    const expireLease = (taskId: string) =>
      t.db
        .update(tasks)
        .set({ leaseExpiresAt: sql`now() - interval '1 second'` })
        .where(eq(tasks.id, taskId));

    it("rejects a commit made after expiry but before the reclaim, and changes nothing", async () => {
      const run = await running();
      const a = await insertTask(t.db, run.id, { key: "a" });
      const first = await claimOne();
      await expireLease(a.id);
      const before = await counts();
      await expect(commitSuccess(t.db, lease(first), result())).rejects.toBeInstanceOf(LeaseLost);
      await expect(
        commitFailure(t.db, lease(first), { errorCode: "timeout" }, config),
      ).rejects.toBeInstanceOf(LeaseLost);
      expect(await counts()).toEqual(before);
      expect((await taskRow(a.id)).status).toBe("running");
    });

    it("reclaim of an exhausted lease skips dependents and settles the run", async () => {
      const run = await running();
      const a = await insertTask(t.db, run.id, { key: "a", maxAttempts: 1 });
      const b = await insertTask(t.db, run.id, { key: "b", status: "blocked" });
      await dep(run.id, b.id, a.id);
      await claimOne();
      await expireLease(a.id);
      expect(await claim(t.db, "w2", 1, config)).toEqual([]);
      expect((await taskRow(a.id)).status).toBe("failed");
      expect((await taskRow(b.id)).status).toBe("skipped");
      const ended = await runRow(run.id);
      expect(ended.status).toBe("failed");
      expect(ended.endedAt).not.toBeNull();
      expect(await evs(run.id, "run.completed")).toHaveLength(1);
    });
  });

  describe("settleRun and promote", () => {
    it("moves pausing to paused when the last running attempt commits", async () => {
      const run = await running();
      await insertTask(t.db, run.id, { key: "a" });
      await insertTask(t.db, run.id, { key: "b", status: "blocked" });
      const c = await claimOne();
      await t.db.update(runs).set({ status: "pausing" }).where(eq(runs.id, run.id));
      await commitSuccess(t.db, lease(c), result());
      expect((await runRow(run.id)).status).toBe("paused");
      expect(await evs(run.id, "run.paused")).toHaveLength(1);
    });

    it("ends a run completed once, only when every task is terminal", async () => {
      const run = await running();
      await insertTask(t.db, run.id, { key: "a" });
      await insertTask(t.db, run.id, { key: "b" });
      const [c1, c2] = await claim(t.db, "w1", 2, config);
      await commitSuccess(t.db, lease(must(c1)), result());
      expect((await runRow(run.id)).status).toBe("running");
      await commitSuccess(t.db, lease(must(c2)), result());
      expect(await runRow(run.id)).toMatchObject({ status: "completed" });
      expect((await evs(run.id, "run.completed")).map((e) => e.payload)).toEqual([
        { status: "completed" },
      ]);
    });

    it("promotes stale tasks whose dependencies succeeded and leaves chained ones", async () => {
      const run = await running();
      const d = await insertTask(t.db, run.id, { key: "d", status: "succeeded" });
      const s1 = await insertTask(t.db, run.id, { key: "s1", status: "stale" });
      const s2 = await insertTask(t.db, run.id, { key: "s2", status: "stale" });
      await dep(run.id, s1.id, d.id);
      await dep(run.id, s2.id, s1.id);
      expect(await t.db.transaction((tx) => promote(tx, run.id))).toEqual(["s1"]);
      expect((await taskRow(s1.id)).status).toBe("ready");
      expect((await taskRow(s2.id)).status).toBe("stale");
    });
  });
});
