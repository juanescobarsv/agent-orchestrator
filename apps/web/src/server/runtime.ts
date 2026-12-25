import { randomUUID } from "node:crypto";
import {
  createClaudeCliProvider,
  createExecutor,
  createReplayProvider,
  loadRecordings,
  promptVersionOf,
  withBudget,
  withScenarios,
  type LlmProvider,
} from "@orchestrator/ai";
import { createDailyGuard, getRunSnapshot, runWorker } from "@orchestrator/engine";
import { getEnv, type RunStatus, type TaskExecutor } from "@orchestrator/shared";
import { getDb, getPool } from "./db";

export const DRAIN_BUDGET_MS = 25_000;

function buildExecutor(): TaskExecutor {
  const env = getEnv();
  if (env.PUBLIC_DEMO) throw new Error("demo_read_only");
  const guard = createDailyGuard(getDb(), "app", env.DAILY_LLM_CALL_LIMIT);
  let provider: LlmProvider;
  switch (env.AI_PROVIDER) {
    case "replay":
      provider = withBudget(
        createReplayProvider({ recordings: loadRecordings(), speed: env.REPLAY_SPEED }),
        guard,
      );
      break;
    case "claude-cli":
      provider = withBudget(createClaudeCliProvider({ timeoutMs: env.PROVIDER_TIMEOUT_MS }), guard);
      break;
    case "fake":
      throw new Error("the request driver does not run the fake provider");
  }
  return withScenarios(createExecutor({ provider, models: { haiku: "haiku", sonnet: "sonnet" } }));
}

export async function drainRun(
  runId: string,
  opts: { executor?: TaskExecutor; budgetMs?: number; signal?: AbortSignal } = {},
): Promise<RunStatus | null> {
  const executor = opts.executor ?? buildExecutor();
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), opts.budgetMs ?? DRAIN_BUDGET_MS);
  opts.signal?.addEventListener("abort", () => stop.abort(), { once: true });
  try {
    await runWorker({
      pool: getPool(),
      executor,
      promptVersionOf,
      workerId: `drain-${randomUUID().slice(0, 8)}`,
      concurrency: getEnv().WORKER_CONCURRENCY,
      signal: stop.signal,
      untilRunTerminal: [runId],
    });
  } finally {
    clearTimeout(timer);
  }
  return (await getRunSnapshot(getDb(), runId))?.run.status ?? null;
}
