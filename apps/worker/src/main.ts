import { randomUUID } from "node:crypto";
import { createExecutor, withScenarios } from "@orchestrator/ai";
import { createDb } from "@orchestrator/engine";
import { createLogger, parseEnv } from "@orchestrator/shared";
import { drainOn, runProcess } from "./runtime";

const log = createLogger();

async function main(): Promise<void> {
  const env = parseEnv();
  if (env.PUBLIC_DEMO) throw new Error("the worker does not run when PUBLIC_DEMO=1");
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const handle = createDb(env.DATABASE_URL, { max: env.WORKER_CONCURRENCY + 2 });
  const controller = new AbortController();
  drainOn(process, controller);
  const workerId = `worker-${process.pid}-${randomUUID().slice(0, 8)}`;
  log.info("worker_started");
  try {
    await runProcess({
      env,
      handle,
      workerId,
      signal: controller.signal,
      makeExecutor: (provider) =>
        withScenarios(createExecutor({ provider, models: { haiku: "haiku", sonnet: "sonnet" } })),
    });
  } finally {
    await handle.pool.end();
  }
  log.info("worker_drained");
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    log.error("worker_failed", { code: error instanceof Error ? error.message : String(error) });
    process.exit(1);
  },
);
