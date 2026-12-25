import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  createClaudeCliProvider,
  createExecutor,
  generateCorpus,
  promptVersionOf,
  TEMPLATE_REGISTRY,
  withBudget,
  withFaults,
  type CorpusTemplate,
} from "@orchestrator/ai";
import {
  createDailyGuard,
  createDb,
  createRun,
  type CreateRunInput,
  getRunSnapshot,
  getTelemetry,
  runWorker,
  seedCorpus,
  type DbHandle,
} from "@orchestrator/engine";
import { parseEnv, type Scenario, type TaskExecutor } from "@orchestrator/shared";

export const SPEEDUP_PATH = resolve(
  import.meta.dirname,
  "../../../../packages/evals/results/speedup.json",
);

export type BenchRun = {
  scenario: string;
  concurrency: number;
  run: number;
  runId: string;
  status: string;
  planSource: string | null;
  tasks: number;
  wallMs: number;
  sequentialMs: number;
  ratio: number | null;
  criticalPathMs: number;
  criticalPathBound: number | null;
  tokens: number;
  costUsd: number;
};

export function findScenario(id: string): Scenario {
  const all = Object.values(TEMPLATE_REGISTRY).flatMap((t) => t.scenarios);
  const found = all.find((s) => s.id === id);
  if (!found) throw new Error(`unknown scenario ${id}`);
  return found;
}

export async function benchScenario(opts: {
  handle: DbHandle;
  scenario: Scenario;
  runs: number;
  concurrencies: readonly number[];
  provider: CreateRunInput["provider"];
  makeExecutor: (scenario: Scenario) => TaskExecutor;
}): Promise<BenchRun[]> {
  const { handle, scenario } = opts;
  const { rows } = await handle.pool.query<{ n: number }>(
    "select count(*)::int as n from runs where status in ('planning', 'running', 'pausing', 'paused')",
  );
  const unfinished = rows[0]?.n ?? 0;
  if (unfinished > 0)
    throw new Error(`${unfinished} unfinished run(s): a bench worker would claim their tasks too`);
  const corpus = generateCorpus(scenario.template as CorpusTemplate);
  await seedCorpus(handle.db, corpus);
  const out: BenchRun[] = [];
  for (let run = 1; run <= opts.runs; run++) {
    for (const concurrency of opts.concurrencies) {
      const { runId } = await createRun(handle.db, {
        template: scenario.template,
        scenarioId: scenario.id,
        corpusVersion: corpus.corpusVersion,
        provider: opts.provider,
        tokenBudget: scenario.runTokenBudget,
      });
      await runWorker({
        pool: handle.pool,
        executor: opts.makeExecutor(scenario),
        promptVersionOf,
        workerId: `bench-${randomUUID().slice(0, 8)}`,
        concurrency,
        signal: new AbortController().signal,
        untilRunTerminal: [runId],
      });
      const t = await getTelemetry(handle.db, runId);
      const snap = await getRunSnapshot(handle.db, runId);
      if (!t || !snap) throw new Error(`run ${runId} has no telemetry`);
      out.push({
        scenario: scenario.id,
        concurrency,
        run,
        runId,
        status: snap.run.status,
        planSource: snap.run.planSource,
        tasks: snap.tasks.length,
        wallMs: t.wallMs,
        sequentialMs: t.sequentialMs,
        ratio: t.ratio,
        criticalPathMs: t.criticalPathMs,
        criticalPathBound: t.criticalPathMs > 0 ? t.sequentialMs / t.criticalPathMs : null,
        tokens: t.totals.inputTokens + t.totals.outputTokens,
        costUsd: Number(t.totals.costUsd),
      });
      console.log(JSON.stringify(out.at(-1)));
    }
  }
  return out;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      scenario: { type: "string", multiple: true },
      runs: { type: "string", default: "3" },
      concurrency: { type: "string", default: "1,4" },
    },
  });
  const env = parseEnv();
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  if (env.AI_PROVIDER !== "claude-cli")
    throw new Error("pnpm bench is live: set AI_PROVIDER=claude-cli");
  const concurrencies = values.concurrency.split(",").map(Number);
  const handle = createDb(env.DATABASE_URL, { max: Math.max(...concurrencies) + 4 });
  const live = withBudget(
    createClaudeCliProvider({ timeoutMs: env.PROVIDER_TIMEOUT_MS, env: process.env }),
    createDailyGuard(handle.db, "eval", env.DAILY_EVAL_CALL_LIMIT),
  );
  const startedAt = new Date().toISOString();
  const runs: BenchRun[] = [];
  try {
    for (const id of values.scenario ?? []) {
      runs.push(
        ...(await benchScenario({
          handle,
          scenario: findScenario(id),
          runs: Number(values.runs),
          concurrencies,
          provider: "claude-cli",
          makeExecutor: (s) =>
            createExecutor({
              provider: withFaults(live, s.faults),
              models: { haiku: "haiku", sonnet: "sonnet" },
            }),
        })),
      );
    }
  } finally {
    await handle.pool.end();
  }
  await mkdir(dirname(SPEEDUP_PATH), { recursive: true });
  const ids = new Set(runs.map((r) => r.scenario));
  const previous = await readFile(SPEEDUP_PATH, "utf8").then(
    (text) => (JSON.parse(text) as { runs: BenchRun[] }).runs.filter((r) => !ids.has(r.scenario)),
    () => [],
  );
  const result = {
    provider: "claude-cli",
    models: ["haiku", "sonnet"],
    date: startedAt.slice(0, 10),
    runs: [...previous, ...runs],
  };
  await writeFile(SPEEDUP_PATH, `${JSON.stringify(result, null, 2)}\n`);
}

if (process.argv[1]?.endsWith("bench.ts")) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
