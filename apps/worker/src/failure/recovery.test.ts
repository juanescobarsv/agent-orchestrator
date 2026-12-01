import {
  checkInvariants,
  createTestDatabase,
  eventCount,
  startScenario,
  waitForRunEnd,
  waitUntil,
  type DagSpec,
  type RunOutcome,
  type TestDatabase,
} from "@orchestrator/engine/testing";
import { pauseRun, resumeRun } from "@orchestrator/engine";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  attemptsOf,
  baselineOf,
  DAGS,
  eventsOf,
  expectConverged,
  hasDb,
  rowsOf,
  TEMPLATES,
  useTemplateDatabase,
} from "../testing/fixtures";
import { keepAlive, sigkill, spawnWorker, stop } from "../testing/spawner";

const RANDOM_RUNS = Number(process.env.FAILURE_RANDOM_RUNS ?? 50);
const SEED = 20_260_201;

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

async function inPool<T>(size: number, items: number[], fn: (item: number) => Promise<T>) {
  const queue = [...items];
  const out: T[] = [];
  await Promise.all(
    Array.from({ length: size }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
        out.push(await fn(item));
      }
    }),
  );
  return out;
}

describe.skipIf(!hasDb)("recovery", () => {
  let dropTemplate: () => Promise<void>;
  const baselines = new Map<string, RunOutcome>();

  beforeAll(async () => {
    dropTemplate = await useTemplateDatabase();
    for (const name of TEMPLATES) baselines.set(name, await baselineOf(DAGS[name] ?? []));
  });
  afterAll(() => dropTemplate());

  async function withDb<T>(fn: (t: TestDatabase) => Promise<T>): Promise<T> {
    const t = await createTestDatabase({ max: 4 });
    try {
      return await fn(t);
    } finally {
      await t.close();
    }
  }

  async function killAllAtEvent(name: string, index: number): Promise<boolean> {
    const rng = mulberry32(SEED + index);
    const killAt = 1 + Math.floor(rng() * 24);
    return withDb(async (t) => {
      const runId = await startScenario(t.db, DAGS[name] ?? [], { template: name });
      const pool = ["a", "b"].map((id) =>
        spawnWorker({ url: t.url, id: `${id}-${index}`, env: { TASK_DELAY_MS: "100" } }),
      );
      await waitUntil(
        async () => (await eventCount(t.db, runId)) >= killAt,
        60_000,
        `event ${killAt}`,
      );
      await Promise.all(pool.map(sigkill));
      const [run] = await rowsOf<{ ended_at: Date | null }>(
        t,
        "select ended_at from runs where id = $1",
        [runId],
      );
      const lone = spawnWorker({ url: t.url, id: `lone-${index}`, env: { TASK_DELAY_MS: "100" } });
      try {
        await waitForRunEnd(t.db, runId, 90_000);
      } finally {
        await stop(lone);
      }
      await expectConverged(t, runId, baselines.get(name) as RunOutcome);
      return run?.ended_at === null;
    }).catch((error: unknown) => {
      throw new Error(`${name} run ${index} (seed ${SEED + index}, kill at event ${killAt})`, {
        cause: error,
      });
    });
  }

  describe.each(TEMPLATES)("%s", (name) => {
    it(`finishes with one worker after every worker is killed at a seeded event index, ${RANDOM_RUNS} runs`, async () => {
      const indexes = Array.from({ length: RANDOM_RUNS }, (_, i) => i);
      const killedMidRun = await inPool(4, indexes, (i) => killAllAtEvent(name, i));
      expect(killedMidRun.filter(Boolean).length).toBeGreaterThan(RANDOM_RUNS / 2);
    }, 540_000);
  });

  it("fails a worker-killing task at max_attempts while three other runs complete", async () => {
    const poison: DagSpec[] = [
      { key: "poison", role: "researcher", dependsOn: [] },
      { key: "after-poison", role: "critic", dependsOn: ["poison"] },
    ];
    const market = DAGS["market-analysis"] ?? [];
    await withDb(async (t) => {
      const poisonRun = await startScenario(t.db, poison);
      const others = [];
      for (let i = 0; i < 3; i++)
        others.push(await startScenario(t.db, market, { maxAttempts: 10 }));
      const pool = keepAlive(
        {
          url: t.url,
          env: {
            CRASH_POINT: "provider",
            CRASH_TASK: "poison",
            CRASH_ATTEMPT: "0",
            TASK_DELAY_MS: "50",
          },
        },
        2,
      );
      try {
        await Promise.all([poisonRun, ...others].map((id) => waitForRunEnd(t.db, id, 120_000)));
      } finally {
        await pool.stop();
      }
      const attempts = await attemptsOf(t, poisonRun, "poison");
      expect(attempts).toHaveLength(3);
      expect(attempts.every((a) => a.status === "abandoned")).toBe(true);
      expect(await eventsOf(t, poisonRun, "lease.expired", "poison")).toHaveLength(3);
      expect(
        await rowsOf(t, "select key, status from tasks where run_id = $1 order by key", [
          poisonRun,
        ]),
      ).toEqual([
        { key: "after-poison", status: "skipped" },
        { key: "poison", status: "failed" },
      ]);
      expect(await checkInvariants(t.db, poisonRun)).toEqual([]);
      for (const id of others)
        await expectConverged(t, id, baselines.get("market-analysis") as RunOutcome);
    });
  }, 180_000);

  it("kills a worker during the pause drain and resumes twice into one run.resumed", async () => {
    const dag = DAGS["market-analysis"] ?? [];
    await withDb(async (t) => {
      const runId = await startScenario(t.db, dag);
      const first = spawnWorker({ url: t.url, id: "drain-a", env: { TASK_DELAY_MS: "600" } });
      await waitUntil(
        async () =>
          (await rowsOf(t, "select 1 from tasks where run_id = $1 and status = 'running'", [runId]))
            .length > 0,
        30_000,
        "a running task",
      );
      expect(await pauseRun(t.db, runId)).toEqual({ status: "pausing" });
      await sigkill(first);
      const second = spawnWorker({ url: t.url, id: "drain-b" });
      try {
        await waitUntil(
          async () =>
            (
              await rowsOf<{ status: string }>(t, "select status from runs where id = $1", [runId])
            )[0]?.status === "paused",
          30_000,
          "the run to pause",
        );
        const resumed = await Promise.all([resumeRun(t.db, runId), resumeRun(t.db, runId)]);
        expect(resumed.filter((r) => r.resumed)).toHaveLength(1);
        await waitForRunEnd(t.db, runId, 60_000);
      } finally {
        await stop(second);
      }
      expect(await eventsOf(t, runId, "run.resumed")).toHaveLength(1);
      expect(await eventsOf(t, runId, "lease.expired")).not.toHaveLength(0);
      await expectConverged(t, runId, baselines.get("market-analysis") as RunOutcome);
    });
  }, 120_000);
});
