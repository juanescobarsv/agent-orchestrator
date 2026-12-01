import {
  ATTEMPT_STATUSES,
  CHECKPOINT_KINDS,
  ERROR_CODES,
  EVENT_TYPES,
  ROLES,
  RUN_STATUSES,
  TASK_STATUSES,
} from "@orchestrator/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "../testing/db-harness";
import { fulfilled, raceN } from "../testing/race";
import { lockRun, withTx, type Tx } from "./client";
import { runs } from "./schema";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);

describe.skipIf(!hasDb)("schema", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
  });
  afterAll(async () => {
    await t?.close();
  });

  const q = (text: string, values: unknown[] = []) => t.pool.query(text, values);
  const code = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return (e as { code?: string }).code;
    }
    return "ok";
  };

  const newRun = async (seeded = false) =>
    (
      await q(
        `insert into runs (template, corpus_version, provider, token_budget, seeded)
         values ('t', 'v1', 'fake', 1000, $1) returning id`,
        [seeded],
      )
    ).rows[0].id as string;
  const newTask = async (runId: string, key = "k") =>
    (
      await q(
        `insert into tasks (run_id, key, role, spec, status, max_attempts, token_budget)
         values ($1, $2, 'researcher', '{}', 'ready', 3, 100) returning id`,
        [runId, key],
      )
    ).rows[0].id as string;
  const newAttempt = async (runId: string, taskId: string, no = 1) =>
    (
      await q(
        `insert into attempts (task_id, run_id, attempt_no, worker_id) values ($2, $1, $3, 'w') returning id`,
        [runId, taskId, no],
      )
    ).rows[0].id as string;
  const newCheckpoint = (taskId: string, version = 1) =>
    q(
      `insert into checkpoints (task_id, version, kind, author, payload, payload_hash)
       values ($1, $2, 'agent_output', 'a', '{}', 'h')`,
      [taskId, version],
    );
  const newEvent = (runId: string, seq = 1) =>
    q(`insert into events (run_id, seq, type) values ($1, $2, 'run.created')`, [runId, seq]);

  it("creates the architecture tables", async () => {
    const { rows } = await q(
      `select table_name from information_schema.tables where table_schema = 'public'`,
    );
    const names = rows.map((r) => r.table_name);
    for (const n of [
      "runs",
      "tasks",
      "task_deps",
      "attempts",
      "checkpoints",
      "events",
      "documents",
      "passages",
      "daily_budget",
    ]) {
      expect(names).toContain(n);
    }
  });

  it("raises 23505 on duplicate keys", async () => {
    const runId = await newRun();
    const taskId = await newTask(runId, "dup");
    await newAttempt(runId, taskId, 1);
    await newCheckpoint(taskId, 1);
    await newEvent(runId, 1);
    expect(await code(newTask(runId, "dup"))).toBe("23505");
    expect(await code(newAttempt(runId, taskId, 1))).toBe("23505");
    expect(await code(newCheckpoint(taskId, 1))).toBe("23505");
    expect(await code(newEvent(runId, 1))).toBe("23505");
    expect(await code(newEvent(runId, 2))).toBe("ok");
  });

  it("rejects an edge between tasks of two runs and accepts one inside a run", async () => {
    const r1 = await newRun();
    const r2 = await newRun();
    const a = await newTask(r1, "a");
    const b = await newTask(r1, "b");
    const c = await newTask(r2, "c");
    const edge = (run: string, from: string, to: string) =>
      q(`insert into task_deps (run_id, task_id, depends_on_task_id) values ($1, $2, $3)`, [
        run,
        from,
        to,
      ]);
    expect(await code(edge(r1, a, c))).toBe("23503");
    expect(await code(edge(r2, a, b))).toBe("23503");
    expect(await code(edge(r1, a, b))).toBe("ok");
  });

  it("rejects an unknown status value", async () => {
    const runId = await newRun();
    expect(await code(q(`update runs set status = 'bogus' where id = $1`, [runId]))).toBe("23514");
    expect(await code(q(`update runs set status = 'running' where id = $1`, [runId]))).toBe("ok");
    const taskId = await newTask(runId, "s");
    expect(await code(q(`update tasks set status = 'bogus' where id = $1`, [taskId]))).toBe(
      "23514",
    );
    expect(
      await code(q(`insert into events (run_id, seq, type) values ($1, 9, 'bogus')`, [runId])),
    ).toBe("23514");
  });

  describe("triggers", () => {
    it("forbid UPDATE, DELETE and TRUNCATE on events", async () => {
      const runId = await newRun();
      await newEvent(runId, 1);
      const raised = "23000";
      expect(
        await code(q(`update events set type = 'run.paused' where run_id = $1`, [runId])),
      ).toBe(raised);
      expect(await code(q(`delete from events where run_id = $1`, [runId]))).toBe(raised);
      expect(await code(q(`truncate events`))).toBe(raised);
      expect((await q(`select 1 from events where run_id = $1`, [runId])).rowCount).toBe(1);
    });

    it("forbid UPDATE, DELETE and TRUNCATE on checkpoints", async () => {
      const taskId = await newTask(await newRun(), "cp");
      await newCheckpoint(taskId);
      const raised = "23000";
      expect(
        await code(q(`update checkpoints set author = 'x' where task_id = $1`, [taskId])),
      ).toBe(raised);
      expect(await code(q(`delete from checkpoints where task_id = $1`, [taskId]))).toBe(raised);
      expect(await code(q(`truncate checkpoints`))).toBe(raised);
    });

    it("lets a running attempt end and freezes it afterwards", async () => {
      const runId = await newRun();
      const taskId = await newTask(runId, "at");
      const id = await newAttempt(runId, taskId);
      expect(
        await code(
          q(`update attempts set status = 'succeeded', ended_at = now() where id = $1`, [id]),
        ),
      ).toBe("ok");
      expect(await code(q(`update attempts set status = 'failed' where id = $1`, [id]))).toBe(
        "23000",
      );
    });

    it("cascades a non-seeded run delete and blocks a seeded one", async () => {
      const runId = await newRun();
      const taskId = await newTask(runId, "casc");
      const attemptId = await newAttempt(runId, taskId);
      await newCheckpoint(taskId);
      await newEvent(runId);
      expect(await code(q(`delete from runs where id = $1`, [runId]))).toBe("ok");
      for (const [table, col, val] of [
        ["events", "run_id", runId],
        ["checkpoints", "task_id", taskId],
        ["attempts", "id", attemptId],
        ["tasks", "id", taskId],
      ]) {
        expect((await q(`select 1 from ${table} where ${col} = $1`, [val])).rowCount).toBe(0);
      }

      const seeded = await newRun(true);
      const seededTask = await newTask(seeded, "s");
      await newCheckpoint(seededTask);
      expect(await code(q(`delete from runs where id = $1`, [seeded]))).toBe("23000");
      expect((await q(`select 1 from checkpoints where task_id = $1`, [seededTask])).rowCount).toBe(
        1,
      );
    });

    it("protects the children of a seeded run", async () => {
      const seeded = await newRun(true);
      const seededTask = await newTask(seeded, "p");
      const seededAttempt = await newAttempt(seeded, seededTask);
      expect(await code(q(`delete from attempts where id = $1`, [seededAttempt]))).toBe("23000");
      expect(await code(q(`delete from tasks where id = $1`, [seededTask]))).toBe("23000");
      expect(await code(q(`update runs set seeded = false where id = $1`, [seeded]))).toBe("23000");
      expect((await q(`select 1 from attempts where id = $1`, [seededAttempt])).rowCount).toBe(1);
      expect((await q(`select 1 from tasks where id = $1`, [seededTask])).rowCount).toBe(1);

      const plain = await newRun();
      const plainTask = await newTask(plain, "p");
      const plainAttempt = await newAttempt(plain, plainTask);
      expect(await code(q(`delete from attempts where id = $1`, [plainAttempt]))).toBe("ok");
      expect(await code(q(`delete from tasks where id = $1`, [plainTask]))).toBe("ok");
      expect(await code(q(`update runs set seeded = true where id = $1`, [plain]))).toBe("ok");
    });
  });

  describe("runtime", () => {
    it("withTx commits on return and rolls back on throw", async () => {
      const insert = (tx: Tx) =>
        tx
          .insert(runs)
          .values({ template: "t", corpusVersion: "v", provider: "fake", tokenBudget: 1 })
          .returning({ id: runs.id });

      const committed = await withTx(t.db, async (tx) =>
        (await insert(tx)).map((r) => r.id).join(),
      );
      expect((await q(`select 1 from runs where id = $1`, [committed])).rowCount).toBe(1);

      let rolledBack = "";
      await expect(
        withTx(t.db, async (tx) => {
          rolledBack = (await insert(tx)).map((r) => r.id).join();
          throw new Error("boom");
        }),
      ).rejects.toThrow("boom");
      expect(rolledBack).not.toBe("");
      expect((await q(`select 1 from runs where id = $1`, [rolledBack])).rowCount).toBe(0);
    });

    it("lockRun serializes concurrent transactions on one run", async () => {
      const runId = await newRun();
      const order: string[] = [];
      const results = await raceN(4, (i) =>
        withTx(t.db, async (tx) => {
          await lockRun(tx, runId);
          order.push(`in${i}`);
          await new Promise((r) => setTimeout(r, 50));
          order.push(`out${i}`);
          return i;
        }),
      );
      expect(fulfilled(results)).toHaveLength(4);
      for (let k = 0; k < order.length; k += 2) {
        expect(String(order[k]).replace("in", "")).toBe(String(order[k + 1]).replace("out", ""));
      }
    });

    it("lockRun throws for a missing run", async () => {
      await expect(
        withTx(t.db, (tx) => lockRun(tx, "00000000-0000-4000-8000-000000000000")),
      ).rejects.toThrow(/not found/);
    });
  });

  it("SQL check constraints equal the Zod enums", async () => {
    const { rows } = await q(
      `select conname, pg_get_constraintdef(oid) as def from pg_constraint where contype = 'c'`,
    );
    const valuesOf = (name: string) => {
      const def = rows.find((r) => r.conname === name)?.def as string | undefined;
      expect(def, name).toBeDefined();
      return [...String(def).matchAll(/'([^']+)'/g)].map((m) => String(m[1])).sort();
    };
    const cases: [string, readonly string[]][] = [
      ["runs_status_check", RUN_STATUSES],
      ["tasks_status_check", TASK_STATUSES],
      ["tasks_role_check", ROLES],
      ["attempts_status_check", ATTEMPT_STATUSES],
      ["attempts_error_code_check", ERROR_CODES],
      ["checkpoints_kind_check", CHECKPOINT_KINDS],
      ["events_type_check", EVENT_TYPES],
    ];
    for (const [name, zod] of cases) expect(valuesOf(name)).toEqual([...zod].sort());
  });
});
