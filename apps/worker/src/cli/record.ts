import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import {
  allScenarios,
  createClaudeCliProvider,
  createExecutor,
  loadRecordings,
  promptVersionOf,
  recordingFileSchema,
  replayKey,
  RECORDING_FILES,
  withBudget,
  withScenarios,
  type LlmProvider,
  type Recording,
  type RecordingFile,
} from "@orchestrator/ai";
import {
  createDailyGuard,
  createDb,
  createRun,
  dumpSeededRuns,
  getCorpusVersion,
  runWorker,
} from "@orchestrator/engine";
import { isLocalUrl, parseEnv } from "@orchestrator/shared";
import { applyCuratedEdit, statusOf } from "../curated-edit";
import { SEED_SQL_PATH } from "../seed-path";

const RECORDINGS_DIR = fileURLToPath(
  new URL("../../../../packages/ai/recordings/", import.meta.url),
);
async function record(scenarioId: string, editId: string | undefined): Promise<void> {
  const env = parseEnv();
  const scenario = allScenarios().find((s) => s.id === scenarioId);
  if (!scenario?.recorded) throw new Error(`${scenarioId} is not a recorded scenario`);
  if (!env.DATABASE_URL || !isLocalUrl(env.DATABASE_URL)) {
    throw new Error("DATABASE_URL must point at a local, migrated and seeded database");
  }
  const { db, pool } = createDb(env.DATABASE_URL, { max: env.WORKER_CONCURRENCY + 2 });
  try {
    const known = loadRecordings();
    const used: Record<string, Recording> = {};
    const live = withBudget(
      createClaudeCliProvider({ timeoutMs: env.PROVIDER_TIMEOUT_MS }),
      createDailyGuard(db, "app", env.DAILY_LLM_CALL_LIMIT),
    );
    let liveCalls = 0;
    const provider: LlmProvider = {
      name: "claude-cli",
      live: true,
      async complete(req, signal) {
        const key = replayKey(req);
        const hit = known[key];
        if (hit) {
          used[key] = hit;
          // A reused reply keeps its recorded latency, so the seeded run's timings stay real.
          await sleep(hit.latencyMs, undefined, { signal });
          return { ...hit, provider: "claude-cli" };
        }
        liveCalls++;
        const res = await live.complete(req, signal);
        used[key] = {
          text: res.text,
          usage: res.usage,
          model: res.model,
          latencyMs: res.latencyMs,
        };
        return res;
      },
    };

    const corpusVersion = await getCorpusVersion(db, scenario.template);
    if (!corpusVersion) throw new Error("the corpus is not seeded; run pnpm db:seed first");
    const { runId } = await createRun(db, {
      template: scenario.template,
      scenarioId,
      corpusVersion,
      provider: "claude-cli",
      tokenBudget: scenario.runTokenBudget,
      seeded: !editId,
    });
    const stop = new AbortController();
    const worker = runWorker({
      pool,
      executor: withScenarios(
        createExecutor({ provider, models: { haiku: "haiku", sonnet: "sonnet" } }),
      ),
      promptVersionOf,
      workerId: "recorder",
      concurrency: env.WORKER_CONCURRENCY,
      signal: stop.signal,
      untilRunTerminal: [runId],
    });
    if (editId) await applyCuratedEdit(db, runId, scenario.template, editId);
    await worker;

    const status = await statusOf(db, runId);
    const expected =
      Object.keys(scenario.taskBudgetOverrides).length > 0 ? "budget_stopped" : "completed";
    console.log(
      `run ${runId} ended ${status}; ${liveCalls} live calls, ${Object.keys(used).length} requests`,
    );
    await writeRecording(scenarioId, editId, used);
    if (status !== expected)
      throw new Error(`expected ${expected}; kept the recordings so a rerun costs nothing`);
  } finally {
    await pool.end();
  }
}

async function writeRecording(
  scenarioId: string,
  editId: string | undefined,
  used: Record<string, Recording>,
): Promise<void> {
  const base = RECORDING_FILES.find(
    (f) => f.meta.scenarioId === scenarioId && f.meta.edit === null,
  );
  const own = Object.fromEntries(
    Object.entries(used).filter(([key]) => !editId || !base?.recordings[key]),
  );
  const file: RecordingFile = recordingFileSchema.parse({
    meta: {
      scenarioId,
      edit: editId ?? null,
      provider: "claude-cli",
      models: [...new Set(Object.values(own).map((r) => r.model))].sort(),
      date: new Date().toISOString().slice(0, 10),
    },
    recordings: Object.fromEntries(Object.entries(own).sort(([a], [b]) => (a < b ? -1 : 1))),
  });
  const path = `${RECORDINGS_DIR}${scenarioId}${editId ? `.edit-${editId}` : ""}.json`;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  console.log(`wrote ${path} (${Object.keys(own).length} recordings)`);
}

async function dumpSeed(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url || !isLocalUrl(url)) throw new Error("DATABASE_URL must point at a local database");
  const { db, pool } = createDb(url, { max: 2 });
  try {
    await writeFile(SEED_SQL_PATH, await dumpSeededRuns(db), "utf8");
    console.log(`wrote ${SEED_SQL_PATH}`);
  } finally {
    await pool.end();
  }
}

const { values } = parseArgs({
  options: {
    scenario: { type: "string" },
    edit: { type: "string" },
    "dump-seed": { type: "boolean", default: false },
  },
});
const task = values["dump-seed"]
  ? dumpSeed()
  : values.scenario
    ? record(values.scenario, values.edit)
    : Promise.reject(new Error("usage: pnpm record --scenario <id> [--edit <id>] | --dump-seed"));
task.catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
