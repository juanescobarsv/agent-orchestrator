import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseEnv, type Usage } from "@orchestrator/shared";
import { stopRun } from "./budget";
import { commitFailure, commitSuccess, LeaseLost, type Lease } from "./commit";
import { engineConfigFrom } from "./config";
import { runs, tasks } from "./db/schema";
import { claim, type ClaimedTask } from "./queue";
import { createTestDatabase, type TestDatabase } from "./testing/db-harness";
import { insertRun, insertTask } from "./testing/factories";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);
const config = engineConfigFrom(parseEnv({}), { leaseMs: 60_000, backoffJitter: 0 });
const usage: Usage = {
  inputTokens: 5,
  outputTokens: 3,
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

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value;
}

describe.skipIf(!hasDb)("commit and claim guards", () => {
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

  const lease = (c: ClaimedTask): Lease => ({
    taskId: c.taskId,
    runId: c.runId,
    workerId: "w1",
    attemptNo: c.attemptNo,
  });
  const setup = async () => {
    const run = await insertRun(t.db);
    await insertTask(t.db, run.id, { key: "r1" });
    const claimed = must((await claim(t.db, "w1", 1, config))[0]);
    return { run, claimed, l: lease(claimed) };
  };
  const taskStatus = async (id: string) =>
    must((await t.db.select().from(tasks).where(eq(tasks.id, id)))[0]).status;
  const waitForLockWaiter = async () => {
    for (let i = 0; i < 100; i++) {
      const { rows } = await t.pool.query(
        "select 1 from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()",
      );
      if (rows.length > 0) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("no backend waited on a lock");
  };

  describe("usage is validated at the commit boundary", () => {
    const bad: [string, Usage][] = [
      ["negative tokens", { ...usage, inputTokens: -1_000_000 }],
      ["NaN cost", { ...usage, costUsd: Number.NaN }],
      ["fractional tokens", { ...usage, outputTokens: 1.5 }],
    ];
    it.each(bad)("commitSuccess rejects %s and changes nothing", async (_name, u) => {
      const { run, l, claimed } = await setup();
      await expect(
        commitSuccess(t.db, l, { payload: finding, usage: u, inputHash: "h" }),
      ).rejects.toThrow();
      const [after] = await t.db.select().from(runs).where(eq(runs.id, run.id));
      expect(after?.tokensUsed).toBe(0);
      expect(after?.estCostUsd).toBe("0.000000");
      expect(await taskStatus(claimed.taskId)).toBe("running");
    });
    it.each(bad)("commitFailure rejects %s and changes nothing", async (_name, u) => {
      const { run, l, claimed } = await setup();
      await expect(
        commitFailure(t.db, l, { errorCode: "timeout", usage: u }, config),
      ).rejects.toThrow();
      const [after] = await t.db.select().from(runs).where(eq(runs.id, run.id));
      expect(after?.tokensUsed).toBe(0);
      expect(await taskStatus(claimed.taskId)).toBe("running");
    });
  });

  describe("fence", () => {
    it("rejects a commit with another attempt number", async () => {
      const { l, claimed } = await setup();
      const stale = { ...l, attemptNo: l.attemptNo + 1 };
      await expect(
        commitSuccess(t.db, stale, { payload: finding, usage, inputHash: "h" }),
      ).rejects.toBeInstanceOf(LeaseLost);
      await expect(
        commitFailure(t.db, stale, { errorCode: "timeout" }, config),
      ).rejects.toBeInstanceOf(LeaseLost);
      expect(await taskStatus(claimed.taskId)).toBe("running");
    });

    it("rejects a commit whose lease names another run", async () => {
      const { l, claimed } = await setup();
      const other = await insertRun(t.db);
      const wrong = { ...l, runId: other.id };
      await expect(
        commitSuccess(t.db, wrong, { payload: finding, usage, inputHash: "h" }),
      ).rejects.toBeInstanceOf(LeaseLost);
      expect(await taskStatus(claimed.taskId)).toBe("running");
    });
  });

  describe("run lock", () => {
    it.each(["commitSuccess", "commitFailure"] as const)(
      "%s takes the run lock before any task lock",
      async (kind) => {
        const { run, l, claimed } = await setup();
        const holder = await t.pool.connect();
        try {
          await holder.query("begin");
          await holder.query("select id from runs where id = $1 for update", [run.id]);
          const commit =
            kind === "commitSuccess"
              ? commitSuccess(t.db, l, { payload: finding, usage, inputHash: "h" })
              : commitFailure(t.db, l, { errorCode: "timeout", usage }, config);
          const settled = commit.then(
            () => "ok",
            (e: unknown) => String(e),
          );
          await waitForLockWaiter();
          await holder.query("set local lock_timeout = '3s'");
          await holder.query("select id from tasks where id = $1 for update", [claimed.taskId]);
          await holder.query("commit");
          expect(await settled).toBe("ok");
        } finally {
          holder.release();
        }
      },
    );

    it("claim skips a run whose row another transaction holds", async () => {
      const run = await insertRun(t.db);
      await insertTask(t.db, run.id, { key: "r1" });
      const holder = await t.pool.connect();
      try {
        await holder.query("begin");
        await holder.query("select id from runs where id = $1 for update", [run.id]);
        expect(await claim(t.db, "w1", 1, config)).toEqual([]);
        await holder.query("commit");
      } finally {
        holder.release();
      }
      expect(await claim(t.db, "w1", 1, config)).toHaveLength(1);
    });
  });

  it("a run budget stop skips pending tasks of that run only", async () => {
    const a = await insertRun(t.db);
    const b = await insertRun(t.db);
    const aTask = await insertTask(t.db, a.id, { key: "a1", status: "blocked" });
    const bTask = await insertTask(t.db, b.id, { key: "b1", status: "blocked" });
    await t.db.transaction((tx) => stopRun(tx, a.id, "token_budget"));
    expect(await taskStatus(aTask.id)).toBe("skipped");
    expect(await taskStatus(bTask.id)).toBe("blocked");
  });
});
