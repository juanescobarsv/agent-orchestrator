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
  checkpointCount,
  DAGS,
  eventsOf,
  expectConverged,
  hasDb,
  useTemplateDatabase,
} from "../testing/fixtures";
import { LEASE_MS, spawnWorker, stop, type WorkerProcess } from "../testing/spawner";

const dag = DAGS["market-analysis"] ?? [];
const target = dag[0]?.key ?? "";

describe.skipIf(!hasDb)("SIGKILL at each crash point", () => {
  let dropTemplate: () => Promise<void>;
  let baseline: RunOutcome;
  let t: TestDatabase;
  const workers: WorkerProcess[] = [];

  beforeAll(async () => {
    dropTemplate = await useTemplateDatabase();
    baseline = await baselineOf(dag);
  });
  afterAll(() => dropTemplate());
  afterEach(async () => {
    await Promise.all(workers.splice(0).map(stop));
    await t.close();
  });

  async function crashThenRecover(point: string, env: Record<string, string> = {}) {
    t = await createTestDatabase({ max: 4 });
    const runId = await startScenario(t.db, dag);
    const crashing = spawnWorker({
      url: t.url,
      id: `crash-${point}`,
      env: { CRASH_POINT: point, CRASH_TASK: target, TASK_DELAY_MS: "100", ...env },
    });
    workers.push(crashing);
    const exit = await crashing.exited;
    const killedAt = Date.now();
    expect(exit.signal).toBe("SIGKILL");
    const afterCrash = {
      checkpoints: await checkpointCount(t, runId, target),
      attempts: await attemptsOf(t, runId, target),
    };
    const finisher = spawnWorker({ url: t.url, id: `finish-${point}` });
    workers.push(finisher);
    await waitForRunEnd(t.db, runId, 60_000);
    return { runId, killedAt, afterCrash };
  }

  it.each(["provider", "after_provider", "db_drop"])(
    "kill at %s leaves no partial rows and another worker finishes the task",
    async (point) => {
      const { runId, killedAt, afterCrash } = await crashThenRecover(point);
      expect(afterCrash.checkpoints).toBe(0);
      expect(afterCrash.attempts).toMatchObject([
        { attempt_no: 1, status: "running", ended_at: null },
      ]);

      const expired = await eventsOf(t, runId, "lease.expired", target);
      expect(expired).toHaveLength(1);
      expect(expired[0]?.payload).toMatchObject({ attemptNo: 1, outcome: "retry" });
      expect(await attemptsOf(t, runId, target)).toMatchObject([
        { attempt_no: 1, status: "abandoned" },
        { attempt_no: 2, status: "succeeded" },
      ]);

      const reclaimed = (await eventsOf(t, runId, "task.claimed", target)).find(
        (e) => e.payload.attemptNo === 2,
      );
      expect(reclaimed).toBeDefined();
      expect((reclaimed?.at.getTime() ?? Infinity) - killedAt).toBeLessThanOrEqual(
        LEASE_MS + 15_000,
      );
      await expectConverged(t, runId, baseline);
    },
    90_000,
  );

  it("kill right after the commit starts no new attempt", async () => {
    const { runId, afterCrash } = await crashThenRecover("after_commit");
    expect(afterCrash.checkpoints).toBe(1);
    expect(afterCrash.attempts).toMatchObject([{ attempt_no: 1, status: "succeeded" }]);
    expect(await attemptsOf(t, runId, target)).toHaveLength(1);
    expect(await eventsOf(t, runId, "lease.expired", target)).toHaveLength(0);
    await expectConverged(t, runId, baseline);
  }, 90_000);
});
