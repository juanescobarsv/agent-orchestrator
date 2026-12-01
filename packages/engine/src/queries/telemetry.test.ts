import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "../testing/db-harness";
import { getTelemetry } from "./telemetry";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);
const T0 = Date.UTC(2030, 0, 1);
const at = (s: number) => new Date(T0 + s * 1000);

describe.skipIf(!hasDb)("getTelemetry", () => {
  let t: TestDatabase;
  let runId: string;

  const q = async (text: string, values: unknown[] = []) => (await t.pool.query(text, values)).rows;

  async function insertTask(key: string, role: string, deps: string[] = []) {
    const [row] = await q(
      `insert into tasks (run_id, key, role, spec, status, max_attempts, token_budget)
       values ($1, $2, $3, '{}', 'succeeded', 3, 10000) returning id`,
      [runId, key, role],
    );
    for (const d of deps) {
      const [dep] = await q(`select id from tasks where run_id = $1 and key = $2`, [runId, d]);
      await q(`insert into task_deps (run_id, task_id, depends_on_task_id) values ($1, $2, $3)`, [
        runId,
        row.id,
        dep.id,
      ]);
    }
    return row.id as string;
  }

  async function insertAttempt(
    taskId: string,
    no: number,
    status: string,
    start: number,
    end: number,
    usage: [number, number, number, string] | null,
    errorCode: string | null = null,
  ) {
    const [row] = await q(
      `insert into attempts (task_id, run_id, attempt_no, worker_id, status, error_code,
         input_tokens, output_tokens, cached_tokens, est_cost_usd, started_at, ended_at)
       values ($1, $2, $3, 'w1', $4, $5, $6, $7, $8, $9, $10, $11) returning id`,
      [
        taskId,
        runId,
        no,
        status,
        errorCode,
        usage?.[0] ?? null,
        usage?.[1] ?? null,
        usage?.[2] ?? null,
        usage?.[3] ?? null,
        at(start),
        at(end),
      ],
    );
    return row.id as string;
  }

  async function insertEvent(
    seq: number,
    type: string,
    when: number,
    attemptId?: string,
    payload = {},
  ) {
    await q(
      `insert into events (run_id, seq, attempt_id, type, payload, at) values ($1, $2, $3, $4, $5, $6)`,
      [runId, seq, attemptId ?? null, type, payload, at(when)],
    );
  }

  beforeAll(async () => {
    t = await createTestDatabase();
    const [run] = await q(
      `insert into runs (template, corpus_version, provider, token_budget, status, started_at, ended_at)
       values ('market-analysis', 'v1', 'replay', 100000, 'completed', $1, $2) returning id`,
      [at(0), at(14)],
    );
    runId = run.id;
    const r1 = await insertTask("r1", "researcher");
    const r2 = await insertTask("r2", "researcher");
    const c1 = await insertTask("c1", "critic", ["r1", "r2"]);
    const s1 = await insertTask("s1", "synthesizer", ["c1"]);
    const failed = await insertAttempt(r1, 1, "failed", 0, 2, [100, 0, 0, "0.000100"], "timeout");
    await insertAttempt(r1, 2, "succeeded", 3, 8, [1200, 300, 200, "0.004321"]);
    await insertAttempt(r2, 1, "abandoned", 0, 4, null);
    await insertAttempt(r2, 2, "succeeded", 4, 9, [1000, 250, 0, "0.003000"]);
    await insertAttempt(c1, 1, "succeeded", 9, 13, [2000, 500, 100, "0.008888"]);
    await insertAttempt(
      s1,
      1,
      "budget_stopped",
      13,
      14,
      [900, 400, 0, "0.000007"],
      "budget_exceeded",
    );
    await insertEvent(1, "attempt.failed", 2, failed, { injected: true });
    await insertEvent(2, "run.paused", 5);
    await insertEvent(3, "run.resumed", 7);
  });

  afterAll(async () => {
    await t?.close();
  });

  it("returns null for an unknown run", async () => {
    expect(await getTelemetry(t.db, "00000000-0000-4000-8000-000000000000")).toBeNull();
  });

  it("returns one row per attempt with offsets, durations and the injected flag", async () => {
    const tel = await getTelemetry(t.db, runId);
    expect(tel?.attempts).toHaveLength(6);
    const failed = tel?.attempts.find((a) => a.taskKey === "r1" && a.attemptNo === 1);
    expect(failed).toMatchObject({
      status: "failed",
      errorCode: "timeout",
      injectedFault: true,
      startOffsetMs: 0,
      durationMs: 2000,
      inputTokens: 100,
    });
    const abandoned = tel?.attempts.find((a) => a.status === "abandoned");
    expect(abandoned).toMatchObject({ inputTokens: null, costUsd: null, injectedFault: false });
    expect(tel?.attempts.find((a) => a.taskKey === "r1" && a.attemptNo === 2)).toMatchObject({
      startOffsetMs: 3000,
      injectedFault: false,
    });
  });

  it("per-attempt tokens and cost sum to per-agent and run totals equal to a SQL aggregate", async () => {
    const tel = await getTelemetry(t.db, runId);
    const [agg] = await q(
      `select count(*)::int n, sum(coalesce(input_tokens,0))::int i, sum(coalesce(output_tokens,0))::int o,
              sum(coalesce(cached_tokens,0))::int c, sum(coalesce(est_cost_usd,0))::text cost
       from attempts where run_id = $1`,
      [runId],
    );
    expect(tel?.totals).toEqual({
      attempts: agg.n,
      inputTokens: agg.i,
      outputTokens: agg.o,
      cachedTokens: agg.c,
      costUsd: agg.cost,
    });
    const byRole = await q(
      `select t.role, sum(coalesce(a.input_tokens,0))::int i, sum(coalesce(a.est_cost_usd,0))::text cost
       from attempts a join tasks t on t.id = a.task_id where a.run_id = $1 group by t.role order by t.role`,
      [runId],
    );
    expect(byRole).toHaveLength(3);
    for (const row of byRole) {
      const agent = tel?.perAgent.find((p) => p.role === row.role);
      expect(agent?.inputTokens).toBe(row.i);
      expect(agent?.costUsd).toBe(row.cost);
    }
    const attemptRows = tel?.attempts ?? [];
    expect(attemptRows.reduce((s, a) => s + (a.inputTokens ?? 0), 0)).toBe(tel?.totals.inputTokens);
    expect(tel?.perAgent.reduce((s, p) => s + p.inputTokens, 0)).toBe(tel?.totals.inputTokens);
    expect(tel?.perAgent.reduce((s, p) => s + p.attempts, 0)).toBe(attemptRows.length);
  });

  it("computes wall time minus pauses, sequential-equivalent time, ratio and critical path", async () => {
    const tel = await getTelemetry(t.db, runId);
    expect(tel?.wallMs).toBe(12_000);
    expect(tel?.sequentialMs).toBe(14_000);
    expect(tel?.ratio).toBeCloseTo(14 / 12, 10);
    expect(tel?.criticalPathMs).toBe(9_000);
  });

  it("counts an open pause up to the run end", async () => {
    const [open] = await q(
      `insert into runs (template, corpus_version, provider, token_budget, started_at)
       values ('market-analysis', 'v1', 'replay', 1000, $1) returning id`,
      [at(0)],
    );
    await q(`insert into events (run_id, seq, type, at) values ($1, 1, 'run.paused', $2)`, [
      open.id,
      at(4),
    ]);
    const tel = await getTelemetry(t.db, open.id, at(10));
    expect(tel?.wallMs).toBe(4000);
    expect(tel?.attempts).toEqual([]);
    expect(tel?.ratio).toBe(0);
  });

  it("does not flag a failed attempt whose event payload lacks injected", async () => {
    const [plain] = await q(
      `insert into runs (template, corpus_version, provider, token_budget, started_at)
       values ('market-analysis', 'v1', 'replay', 1000, $1) returning id`,
      [at(0)],
    );
    const [task] = await q(
      `insert into tasks (run_id, key, role, spec, status, max_attempts, token_budget)
       values ($1, 'x1', 'researcher', '{}', 'failed', 1, 1000) returning id`,
      [plain.id],
    );
    const [att] = await q(
      `insert into attempts (task_id, run_id, attempt_no, worker_id, status, error_code, started_at, ended_at)
       values ($1, $2, 1, 'w1', 'failed', 'timeout', $3, $4) returning id`,
      [task.id, plain.id, at(0), at(1)],
    );
    await q(
      `insert into events (run_id, seq, attempt_id, type, payload, at) values ($1, 1, $2, 'attempt.failed', '{}', $3)`,
      [plain.id, att.id, at(1)],
    );
    const tel = await getTelemetry(t.db, plain.id, at(5));
    expect(tel?.attempts).toHaveLength(1);
    expect(tel?.attempts[0]?.injectedFault).toBe(false);
  });
});
