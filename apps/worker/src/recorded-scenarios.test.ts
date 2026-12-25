import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  allScenarios,
  createExecutor,
  createReplayProvider,
  generateCorpus,
  loadRecordings,
  promptVersionOf,
  TEMPLATE_REGISTRY,
  withScenarios,
  type CorpusTemplate,
  type Recordings,
} from "@orchestrator/ai";
import {
  applySeededRuns,
  auditInputHashes,
  createRun,
  getCorpusVersion,
  runWorker,
  seedCorpus,
} from "@orchestrator/engine";
import {
  checkInvariants,
  createTestDatabase,
  type TestDatabase,
} from "@orchestrator/engine/testing";
import { parseEnv } from "@orchestrator/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyCuratedEdit, statusOf, until } from "./curated-edit";
import { runProcess } from "./runtime";
import { SEED_SQL_PATH } from "./seed-path";
import { hasDb, rowsOf, useTemplateDatabase } from "./testing/fixtures";

const TEMPLATES = Object.keys(TEMPLATE_REGISTRY) as CorpusTemplate[];
const RECORDED = allScenarios().filter((s) => s.recorded);
const EXPECTED_STATUS: Record<string, string> = {
  "market-demo": "completed",
  "vendor-demo": "completed",
  "vendor-budget-stop": "budget_stopped",
};
const EDITS = ["qualify-first-claim", "drop-last-claim"];
const TABLES = ["runs", "tasks", "task_deps", "attempts", "checkpoints", "events"];

async function seededDatabase(): Promise<TestDatabase> {
  const t = await createTestDatabase({ max: 8 });
  for (const template of TEMPLATES) await seedCorpus(t.db, generateCorpus(template));
  return t;
}

async function replay(
  t: TestDatabase,
  scenarioId: string,
  opts: { edit?: string; recordings?: Recordings } = {},
): Promise<string> {
  const scenario = RECORDED.find((s) => s.id === scenarioId);
  if (!scenario) throw new Error(`unknown scenario ${scenarioId}`);
  const corpusVersion = await getCorpusVersion(t.db, scenario.template);
  if (!corpusVersion) throw new Error("corpus not seeded");
  const { runId } = await createRun(t.db, {
    template: scenario.template,
    scenarioId,
    corpusVersion,
    provider: "replay",
    tokenBudget: scenario.runTokenBudget,
  });
  const executor = withScenarios(
    createExecutor({
      provider: createReplayProvider({ recordings: opts.recordings ?? loadRecordings() }),
      models: { haiku: "haiku", sonnet: "sonnet" },
    }),
  );
  const worker = runWorker({
    pool: t.pool,
    executor,
    promptVersionOf,
    workerId: "replay-test",
    concurrency: 4,
    signal: new AbortController().signal,
    untilRunTerminal: [runId],
  });
  if (opts.edit) await applyCuratedEdit(t.db, runId, scenario.template, opts.edit);
  await worker;
  return runId;
}

const misses = (t: TestDatabase, runId: string) =>
  rowsOf<{ id: string }>(
    t,
    "select id from attempts where run_id = $1 and error_code = 'replay_miss'",
    [runId],
  );

describe.skipIf(!hasDb)("recorded scenarios", { timeout: 60_000 }, () => {
  let dropTemplate: () => Promise<void>;
  const realPath = process.env.PATH;
  const emptyBin = mkdtempSync(join(tmpdir(), "no-claude-"));

  beforeAll(async () => {
    dropTemplate = await useTemplateDatabase();
    process.env.PATH = emptyBin;
  });
  afterAll(async () => {
    process.env.PATH = realPath;
    rmSync(emptyBin, { recursive: true, force: true });
    await dropTemplate();
  });

  it("runs without a claude binary on PATH", () => {
    const probe = spawnSync("claude", ["--version"]);
    expect((probe.error as NodeJS.ErrnoException | undefined)?.code).toBe("ENOENT");
  });

  it("covers the three recorded scenarios", () => {
    expect(RECORDED.map((s) => s.id).sort()).toEqual(Object.keys(EXPECTED_STATUS).sort());
  });

  it.each(Object.keys(EXPECTED_STATUS))(
    "replays %s to its recorded terminal status with no replay_miss",
    async (scenarioId) => {
      const t = await seededDatabase();
      try {
        const runId = await replay(t, scenarioId);
        expect(await statusOf(t.db, runId)).toBe(EXPECTED_STATUS[scenarioId]);
        const [attempts] = await rowsOf<{ n: number }>(
          t,
          "select count(*)::int as n from attempts where run_id = $1",
          [runId],
        );
        expect(attempts?.n).toBeGreaterThan(0);
        expect(await misses(t, runId)).toEqual([]);
        expect(await checkInvariants(t.db, runId)).toEqual([]);
        expect(await auditInputHashes(t.db, runId, promptVersionOf)).toEqual([]);
      } finally {
        await t.close();
      }
    },
  );

  it.each(EDITS)("replays the market-demo edit branch %s to completion", async (edit) => {
    const t = await seededDatabase();
    try {
      const runId = await replay(t, "market-demo", { edit });
      expect(await statusOf(t.db, runId)).toBe("completed");
      expect(await misses(t, runId)).toEqual([]);
      const edits = await rowsOf<{ version: number }>(
        t,
        `select c.version from checkpoints c join tasks k on k.id = c.task_id
         where k.run_id = $1 and c.kind = 'human_edit'`,
        [runId],
      );
      expect(edits).toHaveLength(1);
      expect(await auditInputHashes(t.db, runId, promptVersionOf)).toEqual([]);
    } finally {
      await t.close();
    }
  });

  it("passes the input hash audit when the worker process runs it", async () => {
    const t = await seededDatabase();
    const stop = new AbortController();
    try {
      const corpusVersion = await getCorpusVersion(t.db, "market-analysis");
      if (!corpusVersion) throw new Error("corpus not seeded");
      const { runId } = await createRun(t.db, {
        template: "market-analysis",
        scenarioId: "market-demo",
        corpusVersion,
        provider: "replay",
        tokenBudget: RECORDED.find((s) => s.id === "market-demo")?.runTokenBudget,
      });
      const running = runProcess({
        env: parseEnv({ NODE_ENV: "test", AI_PROVIDER: "replay", REPLAY_SPEED: "0" }),
        handle: t,
        workerId: "process-test",
        makeExecutor: (provider) =>
          withScenarios(createExecutor({ provider, models: { haiku: "haiku", sonnet: "sonnet" } })),
        signal: stop.signal,
      });
      await until(
        async () => ((await statusOf(t.db, runId)) === "completed" ? true : null),
        "the run to complete",
        50_000,
      );
      stop.abort();
      await running;
      const [stored] = await rowsOf<{ n: number }>(
        t,
        `select count(*)::int as n from checkpoints c join tasks k on k.id = c.task_id
         where k.run_id = $1`,
        [runId],
      );
      expect(stored?.n).toBeGreaterThan(5);
      expect(await auditInputHashes(t.db, runId, promptVersionOf)).toEqual([]);
    } finally {
      stop.abort();
      await t.close();
    }
  });

  it("records a replay_miss for every request when the recordings are empty", async () => {
    const t = await seededDatabase();
    try {
      const runId = await replay(t, "market-demo", { recordings: {} });
      expect((await misses(t, runId)).length).toBeGreaterThan(0);
      expect(await statusOf(t.db, runId)).not.toBe("completed");
    } finally {
      await t.close();
    }
  });
});

describe.skipIf(!hasDb)("seeded runs", { timeout: 60_000 }, () => {
  let dropTemplate: () => Promise<void>;
  let t: TestDatabase;

  const counts = () =>
    Promise.all(
      TABLES.map(async (table) => {
        const [row] = await rowsOf<{ n: number }>(t, `select count(*)::int as n from ${table}`);
        return [table, row?.n] as const;
      }),
    );

  beforeAll(async () => {
    dropTemplate = await useTemplateDatabase();
    t = await seededDatabase();
    await applySeededRuns(t.pool, SEED_SQL_PATH);
  });
  afterAll(async () => {
    await t.close();
    await dropTemplate();
  });

  it("holds the three recorded runs flagged seeded", async () => {
    const seeded = await rowsOf<{ scenario_id: string; status: string }>(
      t,
      "select scenario_id, status from runs where seeded order by scenario_id",
    );
    expect(seeded.map((r) => [r.scenario_id, r.status])).toEqual(
      Object.entries(EXPECTED_STATUS).sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  });

  it("applies twice with the same row counts", async () => {
    const first = await counts();
    expect(first.every(([, n]) => (n ?? 0) > 0)).toBe(true);
    await applySeededRuns(t.pool, SEED_SQL_PATH);
    expect(await counts()).toEqual(first);
  });

  it("passes checkInvariants for every seeded run", async () => {
    const ids = await rowsOf<{ id: string }>(t, "select id from runs where seeded");
    expect(ids).toHaveLength(3);
    for (const { id } of ids) expect(await checkInvariants(t.db, id)).toEqual([]);
  });

  it("gives vendor-budget-stop one retried attempt and one budget_stopped attempt", async () => {
    const [stopped] = await rowsOf<{ n: number }>(
      t,
      `select count(*)::int as n from attempts a join runs r on r.id = a.run_id
       where r.seeded and r.scenario_id = 'vendor-budget-stop' and a.status = 'budget_stopped'`,
    );
    const [retried] = await rowsOf<{ n: number }>(
      t,
      `select count(*)::int as n from (
         select a.task_id from attempts a join runs r on r.id = a.run_id
         where r.seeded and r.scenario_id = 'vendor-budget-stop'
         group by a.task_id having count(*) > 1) x`,
    );
    expect(stopped?.n).toBe(1);
    expect(retried?.n).toBe(1);
  });
});
