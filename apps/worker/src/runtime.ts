import {
  createClaudeCliProvider,
  createReplayProvider,
  loadRecordings,
  promptVersionOf,
  withBudget,
  type LlmProvider,
  type Recordings,
} from "@orchestrator/ai";
import { createDailyGuard, runWorker, type Db, type DbHandle } from "@orchestrator/engine";
import type { Env, TaskExecutor } from "@orchestrator/shared";

export function buildProvider(
  env: Env,
  db: Db,
  recordings: Recordings = loadRecordings(),
): LlmProvider {
  const guard = createDailyGuard(db, "app", env.DAILY_LLM_CALL_LIMIT);
  switch (env.AI_PROVIDER) {
    case "replay":
      return withBudget(createReplayProvider({ recordings, speed: env.REPLAY_SPEED }), guard);
    case "claude-cli":
      return withBudget(createClaudeCliProvider({ timeoutMs: env.PROVIDER_TIMEOUT_MS }), guard);
    case "fake":
      throw new Error("the worker process does not run the fake provider");
  }
}

export function drainOn(
  signals: { once(event: "SIGTERM" | "SIGINT", listener: () => void): unknown },
  controller: AbortController,
): void {
  for (const name of ["SIGTERM", "SIGINT"] as const) {
    signals.once(name, () => controller.abort());
  }
}

export async function runProcess(opts: {
  env: Env;
  handle: DbHandle;
  workerId: string;
  makeExecutor: (provider: LlmProvider) => TaskExecutor;
  signal: AbortSignal;
}): Promise<void> {
  const { env, handle, workerId, signal } = opts;
  await runWorker({
    pool: handle.pool,
    executor: opts.makeExecutor(buildProvider(env, handle.db)),
    promptVersionOf,
    workerId,
    concurrency: env.WORKER_CONCURRENCY,
    signal,
  });
}
