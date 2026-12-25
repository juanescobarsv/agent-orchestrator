import { createFakeProvider, LlmError, withFaults, completeStructured } from "@orchestrator/ai";
import type { LlmProvider } from "@orchestrator/ai";
import { createDb, engineConfigFrom, runWorker, type WorkerHooks } from "@orchestrator/engine";
import { payloadFor } from "@orchestrator/engine/testing";
import {
  ExecutorError,
  parseEnv,
  type Handoff,
  type Role,
  type TaskExecutor,
} from "@orchestrator/shared";
import { z } from "zod";
import { drainOn } from "../runtime";

const PROMPT_VERSION = "prompt-v1";
const CRASH_POINTS = ["provider", "after_provider", "db_drop", "after_commit"] as const;

const options = z.object({
  WORKER_ID: z.string().min(1),
  CRASH_POINT: z.enum(CRASH_POINTS).optional(),
  CRASH_TASK: z.string().optional(),
  CRASH_ATTEMPT: z.coerce.number().int().min(0).default(1),
  TASK_DELAY_MS: z.coerce.number().int().min(0).default(0),
  FAULTS: z
    .string()
    .default("[]")
    .transform((v) =>
      z
        .array(
          z.object({
            taskKey: z.string(),
            attemptNo: z.number(),
            code: z.enum(["timeout", "non_zero_exit", "rate_limited"]),
          }),
        )
        .parse(JSON.parse(v)),
    ),
  INVALID_OUTPUT: z.string().optional(),
});

const env = parseEnv({ ...process.env, NODE_ENV: "test", AI_PROVIDER: "fake" });
const opts = options.parse(process.env);
const url = new URL(env.DATABASE_URL ?? "");
url.searchParams.set("application_name", opts.WORKER_ID);
const { pool } = createDb(url.toString(), { max: env.WORKER_CONCURRENCY + 2 });
pool.on("error", () => undefined);

const die = (): never => {
  process.kill(process.pid, "SIGKILL");
  for (;;) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
};
const crashes = (point: (typeof CRASH_POINTS)[number], key: string, attemptNo: number) =>
  opts.CRASH_POINT === point &&
  opts.CRASH_TASK === key &&
  (opts.CRASH_ATTEMPT === 0 || opts.CRASH_ATTEMPT === attemptNo);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const invalid = new Set((opts.INVALID_OUTPUT ?? "").split(",").filter(Boolean));
const inner = createFakeProvider((req) =>
  invalid.has(`${req.taskKey}:${req.attemptNo}`) ? "not json" : '{"ok":true}',
);
const provider: LlmProvider = withFaults(
  {
    name: "fake",
    live: false,
    async complete(req, signal) {
      await sleep(opts.TASK_DELAY_MS);
      if (crashes("provider", req.taskKey ?? "", req.attemptNo ?? 0)) die();
      return inner.complete(req, signal);
    },
  },
  opts.FAULTS,
);

const executor: TaskExecutor = async (input, signal) => {
  try {
    const { usage } = await completeStructured(
      provider,
      {
        role: input.task.role,
        model: "fake",
        promptVersion: PROMPT_VERSION,
        system: "",
        messages: [{ role: "user", content: input.task.key }],
        maxOutputTokens: 10,
        taskKey: input.task.key,
        attemptNo: input.task.attemptNo,
      },
      z.object({ ok: z.literal(true) }),
      signal,
    );
    return {
      payload: payloadFor(input.task.role as Role, input.task.key) as Handoff,
      usage: { ...usage, inputTokens: 10, outputTokens: 10, costUsd: 0, model: "fake" },
    };
  } catch (error) {
    if (error instanceof LlmError) throw new ExecutorError(error.code, null);
    throw error;
  }
};

const hooks: WorkerHooks = {
  afterProvider: (c) => {
    if (crashes("after_provider", c.key, c.attemptNo)) die();
  },
  inCommit: async (c) => {
    if (!crashes("db_drop", c.key, c.attemptNo)) return;
    process.once("uncaughtException", die);
    const dropped = await pool.query(
      "select pg_terminate_backend(pid) from pg_stat_activity where application_name = $1 and pid <> pg_backend_pid()",
      [opts.WORKER_ID],
    );
    if (!dropped.rowCount) process.exit(2);
    die();
  },
  afterCommit: (c) => {
    if (crashes("after_commit", c.key, c.attemptNo)) die();
  },
};

const controller = new AbortController();
drainOn(process, controller);
await runWorker({
  pool,
  executor,
  promptVersionOf: () => PROMPT_VERSION,
  workerId: opts.WORKER_ID,
  concurrency: env.WORKER_CONCURRENCY,
  signal: controller.signal,
  hooks,
  config: engineConfigFrom(env, { backoffMs: [100, 100, 100], backoffJitter: 0 }),
});
await pool.end();
