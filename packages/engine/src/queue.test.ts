import { and, asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { engineConfigFrom, type EngineConfig } from "./config";
import { attempts, events, runs, tasks } from "./db/schema";
import { appendEvent } from "./events";
import { hashJson, stableStringify } from "./hash";
import { claim, heartbeat } from "./queue";
import { createRun } from "./runs";
import { insertRun, insertTask } from "./testing/factories";
import { createTestDatabase, type TestDatabase } from "./testing/db-harness";
import { fulfilled, raceN } from "./testing/race";
import { parseEnv } from "@orchestrator/shared";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);
const config: EngineConfig = engineConfigFrom(parseEnv({}), { leaseMs: 60_000 });

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value;
}
const taskRow = async (t: TestDatabase, id: string) =>
  must((await t.db.select().from(tasks).where(eq(tasks.id, id)))[0]);
const runRow = async (t: TestDatabase, id: string) =>
  must((await t.db.select().from(runs).where(eq(runs.id, id)))[0]);
const eventsOf = (t: TestDatabase, runId: string, type?: string) =>
  t.db
    .select()
    .from(events)
    .where(type ? and(eq(events.runId, runId), eq(events.type, type)) : eq(events.runId, runId))
    .orderBy(asc(events.seq));

describe("hash", () => {
  it("is stable under key order and differs on content", () => {
    expect(hashJson({ a: 1, b: { c: [1, 2], d: undefined } })).toBe(
      hashJson({ b: { c: [1, 2] }, a: 1 }),
    );
    expect(hashJson({ a: 1 })).not.toBe(hashJson({ a: 2 }));
    expect(stableStringify({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });
});

describe.skipIf(!hasDb)("queue", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase({ max: 30 });
  });
  beforeEach(async () => {
    await t.db.delete(runs);
  });
  afterAll(async () => {
    await t?.close();
  });

  it("createRun inserts a planning run, a ready lead plan task and run.created seq 1", async () => {
    const { runId, planTaskId } = await createRun(
      t.db,
      { template: "market-analysis", corpusVersion: "v", provider: "fake" },
      config,
    );
    expect((await runRow(t, runId)).status).toBe("planning");
    const plan = await taskRow(t, planTaskId);
    expect(plan).toMatchObject({ key: "plan", role: "lead", status: "ready" });
    const evs = await eventsOf(t, runId);
    expect(evs.map((e) => [e.seq, e.type])).toEqual([[1, "run.created"]]);
    expect((await runRow(t, runId)).eventSeq).toBe(1);
  });

  it("createRun writes nothing when the transaction fails", async () => {
    const before = await t.db.select({ n: sql<number>`count(*)::int` }).from(runs);
    await expect(
      createRun(
        t.db,
        { template: "x", corpusVersion: "v", provider: "fake", tokenBudget: -1 },
        config,
      ),
    ).rejects.toThrow();
    const after = await t.db.select({ n: sql<number>`count(*)::int` }).from(runs);
    expect(must(after[0]).n).toBe(must(before[0]).n);
  });

  it("50 concurrent appendEvent calls give seqs 1 to 50 without gap or duplicate", async () => {
    const run = await insertRun(t.db);
    const results = await raceN(50, () =>
      appendEvent(t.db, { runId: run.id, type: "run.resumed" }),
    );
    expect(fulfilled(results)).toHaveLength(50);
    const seqs = (await eventsOf(t, run.id)).map((e) => e.seq);
    expect(seqs).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });

  describe("claim", () => {
    it("returns at most slots due ready tasks with attempt, lease, reservation and event", async () => {
      const run = await insertRun(t.db, { status: "running" });
      for (let i = 0; i < 3; i++) await insertTask(t.db, run.id, { tokenBudget: 100 });
      const got = await claim(t.db, "w1", 2, config);
      expect(got).toHaveLength(2);
      for (const c of got) {
        const row = await taskRow(t, c.taskId);
        expect(row).toMatchObject({ status: "running", attemptNo: 1, leaseOwner: "w1" });
        expect(must(row.leaseExpiresAt).getTime()).toBeGreaterThan(Date.now());
        const att = await t.db.select().from(attempts).where(eq(attempts.taskId, c.taskId));
        expect(att).toHaveLength(1);
        expect(att[0]).toMatchObject({ status: "running", attemptNo: 1, workerId: "w1" });
      }
      expect((await runRow(t, run.id)).tokensReserved).toBe(200);
      expect(await eventsOf(t, run.id, "task.claimed")).toHaveLength(2);
      expect(await claim(t.db, "w1", 0, config)).toEqual([]);
    });

    it("20 concurrent claims on one ready task: exactly one wins", async () => {
      const run = await insertRun(t.db, { status: "running" });
      const task = await insertTask(t.db, run.id);
      const results = await raceN(20, (i) => claim(t.db, `w${i}`, 1, config));
      const winners = fulfilled(results).flat();
      expect(results.every((r) => r.status === "fulfilled")).toBe(true);
      expect(winners.map((w) => w.taskId)).toEqual([task.id]);
      expect(await t.db.select().from(attempts).where(eq(attempts.taskId, task.id))).toHaveLength(
        1,
      );
      expect(await eventsOf(t, run.id, "task.claimed")).toHaveLength(1);
    });

    const blocked: [
      string,
      (runId: string) => Promise<unknown>,
      Partial<typeof runs.$inferInsert>,
    ][] = [
      ["pausing", async () => undefined, { status: "pausing" }],
      ["paused", async () => undefined, { status: "paused" }],
      ["completed", async () => undefined, { status: "completed" }],
      ["failed", async () => undefined, { status: "failed" }],
      ["budget_stopped", async () => undefined, { status: "budget_stopped" }],
    ];
    it.each(blocked)(
      "does not claim when the run is %s, and does when running",
      async (_n, _f, over) => {
        const run = await insertRun(t.db, over);
        const task = await insertTask(t.db, run.id);
        expect(await claim(t.db, "w", 5, config)).toEqual([]);
        expect((await taskRow(t, task.id)).status).toBe("ready");
        await t.db.update(runs).set({ status: "running" }).where(eq(runs.id, run.id));
        expect((await claim(t.db, "w", 5, config)).map((c) => c.taskId)).toEqual([task.id]);
      },
    );

    it("does not claim a task whose run_after is in the future, and does once due", async () => {
      const run = await insertRun(t.db, { status: "running" });
      const task = await insertTask(t.db, run.id, {
        runAfter: sql`now() + interval '1 hour'` as unknown as Date,
      });
      expect(await claim(t.db, "w", 5, config)).toEqual([]);
      await t.db
        .update(tasks)
        .set({ runAfter: sql`now()` })
        .where(eq(tasks.id, task.id));
      expect((await claim(t.db, "w", 5, config)).map((c) => c.taskId)).toEqual([task.id]);
    });

    it("does not claim past the run budget, and does with room", async () => {
      const run = await insertRun(t.db, {
        status: "running",
        tokenBudget: 100,
        tokensUsed: 60,
        tokensReserved: 10,
      });
      const task = await insertTask(t.db, run.id, { tokenBudget: 50 });
      expect(await claim(t.db, "w", 5, config)).toEqual([]);
      await t.db.update(runs).set({ tokenBudget: 120 }).where(eq(runs.id, run.id));
      expect((await claim(t.db, "w", 5, config)).map((c) => c.taskId)).toEqual([task.id]);
      expect((await runRow(t, run.id)).tokensReserved).toBe(60);
    });

    it("skips an oversized task and still claims a smaller one in the same run", async () => {
      const run = await insertRun(t.db, { status: "running", tokenBudget: 100 });
      await insertTask(t.db, run.id, { key: "big", tokenBudget: 500 });
      const small = await insertTask(t.db, run.id, { key: "small", tokenBudget: 40 });
      expect((await claim(t.db, "w", 5, config)).map((c) => c.taskId)).toEqual([small.id]);
    });
  });

  describe("claim across runs when the database fails", () => {
    /** Fails the transaction with this number, counted from 1. */
    const failingTx = (nth: number) => {
      let calls = 0;
      return new Proxy(t.db, {
        get(target, prop) {
          const value: unknown = Reflect.get(target, prop);
          if (typeof value !== "function") return value;
          if (prop !== "transaction") return value.bind(target);
          return (...args: unknown[]) =>
            ++calls === nth
              ? Promise.reject(new Error("connection terminated"))
              : value.apply(target, args);
        },
      });
    };
    const twoRuns = async () => {
      for (let i = 0; i < 2; i++) {
        const run = await insertRun(t.db, { status: "running" });
        await insertTask(t.db, run.id);
      }
    };

    it("returns the tasks it already leased when a later run fails", async () => {
      await twoRuns();
      const got = await claim(failingTx(2), "w1", 5, config);
      const leased = await t.db.select().from(tasks).where(eq(tasks.status, "running"));
      expect(leased).toHaveLength(1);
      expect(got.map((c) => c.taskId)).toEqual(leased.map((r) => r.id));
      expect(await claim(t.db, "w1", 5, config)).toHaveLength(1);
    });

    it("throws when nothing was leased yet", async () => {
      await twoRuns();
      await expect(claim(failingTx(1), "w1", 5, config)).rejects.toThrow("connection terminated");
    });
  });

  describe("heartbeat", () => {
    it("extends the lease for the owner and attempt number only", async () => {
      const run = await insertRun(t.db, { status: "running" });
      await insertTask(t.db, run.id);
      const c = must((await claim(t.db, "owner", 1, config))[0]);
      const lease = { taskId: c.taskId, workerId: "owner", attemptNo: 1 };
      await t.db
        .update(tasks)
        .set({ leaseExpiresAt: sql`now() + interval '20 seconds'` })
        .where(eq(tasks.id, c.taskId));
      expect(await heartbeat(t.db, { ...lease, workerId: "other" }, config)).toBe(false);
      expect(await heartbeat(t.db, { ...lease, attemptNo: 2 }, config)).toBe(false);
      const stale = await taskRow(t, c.taskId);
      expect(must(stale.leaseExpiresAt).getTime() - Date.now()).toBeLessThan(25_000);
      expect(await heartbeat(t.db, lease, config)).toBe(true);
      const fresh = await taskRow(t, c.taskId);
      expect(must(fresh.leaseExpiresAt).getTime() - Date.now()).toBeGreaterThan(30_000);
    });

    it("returns false once the lease has expired", async () => {
      const run = await insertRun(t.db, { status: "running" });
      await insertTask(t.db, run.id);
      const c = must((await claim(t.db, "owner", 1, config))[0]);
      await t.db
        .update(tasks)
        .set({ leaseExpiresAt: sql`now() - interval '1 second'` })
        .where(eq(tasks.id, c.taskId));
      expect(
        await heartbeat(t.db, { taskId: c.taskId, workerId: "owner", attemptNo: 1 }, config),
      ).toBe(false);
    });
  });

  describe("expired leases", () => {
    const expire = (taskId: string) =>
      t.db
        .update(tasks)
        .set({ leaseExpiresAt: sql`now() - interval '1 second'` })
        .where(eq(tasks.id, taskId));

    it.each([
      [1, 2_000],
      [2, 10_000],
      [3, 30_000],
    ])(
      "attempt %i abandoned, reservation released, backoff %i ms within 20%%",
      async (attemptNo, base) => {
        const run = await insertRun(t.db, { status: "running" });
        const task = await insertTask(t.db, run.id, {
          status: "running",
          attemptNo,
          maxAttempts: 4,
          tokenBudget: 100,
          leaseOwner: "dead",
          leaseExpiresAt: sql`now() - interval '1 second'` as unknown as Date,
        });
        await t.db
          .insert(attempts)
          .values({ taskId: task.id, runId: run.id, attemptNo, workerId: "dead" });
        await t.db.update(runs).set({ tokensReserved: 100 }).where(eq(runs.id, run.id));

        const before = Date.now();
        expect(await claim(t.db, "w", 1, config)).toEqual([]);
        const after = Date.now();

        const row = await taskRow(t, task.id);
        expect(row).toMatchObject({
          status: "ready",
          leaseOwner: null,
          leaseExpiresAt: null,
          attemptNo,
        });
        const delay = row.runAfter.getTime();
        expect(delay - after).toBeGreaterThanOrEqual(base * 0.8 - 1_000);
        expect(delay - before).toBeLessThanOrEqual(base * 1.2 + 1_000);
        const att = must(
          (await t.db.select().from(attempts).where(eq(attempts.taskId, task.id)))[0],
        );
        expect(att).toMatchObject({ status: "abandoned" });
        expect(att.endedAt).not.toBeNull();
        expect((await runRow(t, run.id)).tokensReserved).toBe(0);
        const ev = must((await eventsOf(t, run.id, "lease.expired"))[0]);
        expect(ev).toMatchObject({ taskId: task.id, attemptId: att.id });
      },
    );

    it("fails the task at max_attempts and keeps it unclaimable", async () => {
      const run = await insertRun(t.db, { status: "running" });
      const task = await insertTask(t.db, run.id, { maxAttempts: 2 });
      for (let n = 1; n <= 2; n++) {
        await t.db
          .update(tasks)
          .set({ runAfter: sql`now()` })
          .where(eq(tasks.id, task.id));
        const [c] = await claim(t.db, "w", 1, config);
        expect(c?.attemptNo).toBe(n);
        await expire(task.id);
        await claim(t.db, "w", 1, config);
      }
      expect((await taskRow(t, task.id)).status).toBe("failed");
      expect(await eventsOf(t, run.id, "lease.expired")).toHaveLength(2);
      expect(await claim(t.db, "w", 1, config)).toEqual([]);
    });

    it("reclaims in a pausing run without claiming new work", async () => {
      const run = await insertRun(t.db, { status: "pausing" });
      const task = await insertTask(t.db, run.id, {
        status: "running",
        attemptNo: 1,
        leaseOwner: "dead",
        leaseExpiresAt: sql`now() - interval '1 second'` as unknown as Date,
      });
      await t.db
        .insert(attempts)
        .values({ taskId: task.id, runId: run.id, attemptNo: 1, workerId: "dead" });
      expect(await claim(t.db, "w", 1, config)).toEqual([]);
      expect((await taskRow(t, task.id)).status).toBe("ready");
    });
  });

  it("stress: 2 claimers, 8 slots, 3 runs, 200 rounds claim every task exactly once with no deadlock", async () => {
    const runIds = await Promise.all(
      [0, 1, 2].map(async () => (await insertRun(t.db, { status: "running" })).id),
    );
    const claimedIds: string[] = [];
    const errors: unknown[] = [];
    let inserted = 0;
    for (let round = 0; round < 200; round++) {
      for (const runId of runIds) {
        for (let k = 0; k < 4; k++) {
          await insertTask(t.db, runId, { tokenBudget: 10 });
          inserted += 1;
        }
      }
      const results = await raceN(2, (i) => claim(t.db, `stress-${i}`, 8, config));
      for (const r of results) {
        if (r.status === "fulfilled") claimedIds.push(...r.value.map((c) => c.taskId));
        else errors.push(r.reason);
      }
    }
    for (let drain = 0; drain < 50 && claimedIds.length < inserted; drain++) {
      const results = await raceN(2, (i) => claim(t.db, `stress-${i}`, 8, config));
      for (const r of results) {
        if (r.status === "fulfilled") claimedIds.push(...r.value.map((c) => c.taskId));
        else errors.push(r.reason);
      }
    }
    expect(errors.filter((e) => (e as { code?: string }).code === "40P01")).toEqual([]);
    expect(errors).toEqual([]);
    expect(inserted).toBe(2400);
    expect(claimedIds).toHaveLength(inserted);
    expect(new Set(claimedIds).size).toBe(inserted);
    const counted = await t.db
      .select({ n: sql<number>`count(*)::int` })
      .from(attempts)
      .where(sql`${attempts.runId} in ${runIds}`);
    expect(must(counted[0]).n).toBe(inserted);
    const dupes = await t.db.execute(
      sql`select task_id from attempts group by task_id having count(*) > 1`,
    );
    expect(dupes.rows).toEqual([]);
  }, 120_000);
});
