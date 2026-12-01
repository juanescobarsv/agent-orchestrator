import {
  createTestDatabase,
  startScenario,
  waitForRunEnd,
  type RunOutcome,
  type TestDatabase,
} from "@orchestrator/engine/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  attemptsOf,
  baselineOf,
  DAGS,
  eventsOf,
  expectConverged,
  hasDb,
  useTemplateDatabase,
} from "../testing/fixtures";
import { spawnWorker, stop } from "../testing/spawner";

const dag = DAGS["market-analysis"] ?? [];
const [timeoutKey = "", exitKey = "", rateKey = "", invalidKey = ""] = dag.map((n) => n.key);

describe.skipIf(!hasDb)("provider faults", () => {
  let dropTemplate: () => Promise<void>;
  let baseline: RunOutcome;
  let t: TestDatabase;

  beforeAll(async () => {
    dropTemplate = await useTemplateDatabase();
    baseline = await baselineOf(dag);
  });
  afterAll(() => dropTemplate());
  afterEach(() => t.close());

  it("retries timeout, non-zero exit and rate limit with backoff, and fails invalid output twice", async () => {
    t = await createTestDatabase({ max: 4 });
    const runId = await startScenario(t.db, dag);
    const faults = [
      { taskKey: timeoutKey, attemptNo: 1, code: "timeout" },
      { taskKey: exitKey, attemptNo: 1, code: "non_zero_exit" },
      { taskKey: rateKey, attemptNo: 1, code: "rate_limited" },
    ];
    const worker = spawnWorker({
      url: t.url,
      id: "faulty",
      env: { FAULTS: JSON.stringify(faults), INVALID_OUTPUT: `${invalidKey}:1` },
    });
    try {
      await waitForRunEnd(t.db, runId, 60_000);
    } finally {
      await stop(worker);
    }

    const failures = await eventsOf(t, runId, "attempt.failed");
    expect(failures).toHaveLength(4);
    for (const { taskKey, code } of [...faults, { taskKey: invalidKey, code: "invalid_output" }]) {
      expect(failures.find((e) => e.payload.key === taskKey)?.payload).toMatchObject({
        errorCode: code,
        retry: true,
        backoffMs: 100,
      });
      expect(await attemptsOf(t, runId, taskKey)).toMatchObject([
        { attempt_no: 1, status: "failed", error_code: code },
        { attempt_no: 2, status: "succeeded", error_code: null },
      ]);
    }
    await expectConverged(t, runId, baseline);
  }, 90_000);
});
