import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./db-harness";
import { drain, type DagSpec } from "./dag-scenario";
import { checkInvariants, type InvariantRule } from "./invariants";
import { eventCount, outcomeOf, startScenario, waitForRunEnd, waitUntil } from "./scenario-runner";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);

const dag: DagSpec[] = [
  { key: "a", role: "researcher", dependsOn: [] },
  { key: "b", role: "critic", dependsOn: ["a"] },
];

const corruptions: [InvariantRule, string][] = [
  [
    "duplicate_version",
    `alter table checkpoints drop constraint checkpoints_task_version_unique;
     insert into checkpoints (task_id, version, kind, attempt_id, author, payload, payload_hash, input_hash)
       select task_id, version, kind, attempt_id, author, payload, payload_hash, input_hash from checkpoints limit 1`,
  ],
  [
    "running_without_lease",
    `update tasks set status = 'running', lease_owner = null, lease_expires_at = null where key = 'a'`,
  ],
  ["counter_mismatch", `update runs set tokens_used = tokens_used + 1`],
  [
    "wrong_hash",
    `with wrong as (
       insert into checkpoints (task_id, version, kind, author, payload, payload_hash)
         select task_id, 2, kind, author, payload, 'wrong' from checkpoints order by task_id limit 1
         returning id, task_id)
     update tasks set current_checkpoint_id = wrong.id from wrong where tasks.id = wrong.task_id`,
  ],
  [
    "event_seq_gap",
    `insert into events (run_id, seq, type) select id, event_seq + 2, 'run.resumed' from runs`,
  ],
  [
    "attempt_after_success",
    `insert into attempts (task_id, run_id, attempt_no, worker_id)
       select task_id, run_id, attempt_no + 1, 'late' from attempts where status = 'succeeded' limit 1`,
  ],
];

describe.skipIf(!hasDb)("checkInvariants", () => {
  let t: TestDatabase;
  let runId: string;

  beforeEach(async () => {
    t = await createTestDatabase({ max: 3 });
    runId = await startScenario(t.db, dag);
    await drain(t.db);
  });
  afterEach(() => t.close());

  it("passes on a completed run", async () => {
    expect(await checkInvariants(t.db, runId)).toEqual([]);
  });

  it.each(corruptions)("reports %s", async (rule, statement) => {
    expect(await checkInvariants(t.db, runId)).toEqual([]);
    await t.pool.query(statement);
    const rules = (await checkInvariants(t.db, runId)).map((v) => v.rule);
    expect(rules).toContain(rule);
  });
});

describe.skipIf(!hasDb)("scenario runner", () => {
  let t: TestDatabase;
  beforeEach(async () => {
    t = await createTestDatabase({ max: 3 });
  });
  afterEach(() => t.close());

  it("applies template and max attempts and reports the drained outcome", async () => {
    const runId = await startScenario(t.db, dag, { template: "vendor-audit", maxAttempts: 7 });
    const { rows } = await t.pool.query(
      "select r.template, array_agg(distinct k.max_attempts) as max from runs r join tasks k on k.run_id = r.id where r.id = $1 group by r.template",
      [runId],
    );
    expect(rows).toEqual([{ template: "vendor-audit", max: [7] }]);
    expect(await eventCount(t.db, runId)).toBe(0);

    await drain(t.db);
    await waitForRunEnd(t.db, runId, 1_000);
    const outcome = await outcomeOf(t.db, runId);
    expect(outcome.status).toBe("completed");
    expect(outcome.tasks.a?.checkpoints).toHaveLength(1);
    expect(await eventCount(t.db, runId)).toBeGreaterThan(0);
  });

  it("times out with the awaited condition in the message", async () => {
    const runId = await startScenario(t.db, dag);
    await expect(waitForRunEnd(t.db, runId, 60)).rejects.toThrow(/timed out after 60 ms.*to end/);
    await expect(waitUntil(async () => false, 30, "nothing")).rejects.toThrow(/nothing/);
  });
});
