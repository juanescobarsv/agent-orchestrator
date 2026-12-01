import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import type { ChildProcess } from "node:child_process";
import { test as base } from "@playwright/test";
import { createDb, type DbHandle } from "@orchestrator/engine";
import {
  createDatabase,
  dropDatabase,
  launch,
  stopProcess,
  WEB_DIR,
  WORKER_DIR,
  withDatabase,
} from "./support/process";

export type Stack = {
  origin: string;
  handle: DbHandle;
  /** The replay worker process; null when the spec seeds every state by hand. */
  worker: ChildProcess | null;
};

export type StackOptions = {
  worker?: boolean;
  env?: Record<string, string>;
};

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

async function untilHealthy(origin: string): Promise<void> {
  for (const deadline = Date.now() + 60_000; Date.now() < deadline;) {
    try {
      if ((await fetch(`${origin}/api/health`)).ok) return;
    } catch {
      // the server is still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`${origin} did not become healthy`);
}

/** A database cloned from the migrated and seeded template, the production server, and one replay worker. */
async function startStack(
  opts: StackOptions,
  origin: string,
): Promise<{ stack: Stack; close: () => Promise<void> }> {
  const template = process.env.AO_E2E_TEMPLATE;
  const testUrl = process.env.DATABASE_URL_TEST;
  if (!template || !testUrl) throw new Error("e2e global setup did not run");
  const name = `ao_e2e_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  createDatabase(name, template);
  const url = withDatabase(testUrl, name);
  const handle = createDb(url, { max: 4 });
  handle.pool.on("error", () => undefined);
  const port = new URL(origin).port;
  const env = {
    DATABASE_URL: url,
    AI_PROVIDER: "replay",
    ENGINE_DRIVER: "worker",
    ...(process.env.REPLAY_SPEED ? { REPLAY_SPEED: process.env.REPLAY_SPEED } : {}),
    ...opts.env,
  };
  const web = launch(
    [
      "node",
      require.resolve("next/dist/bin/next"),
      "start",
      "--port",
      port,
      "--hostname",
      "127.0.0.1",
    ],
    WEB_DIR,
    env,
  );
  const worker =
    (opts.worker ?? true)
      ? launch(["node", "--import", "tsx", "src/main.ts"], WORKER_DIR, {
          ...env,
          POLL_MS: "100",
          WORKER_CONCURRENCY: "6",
        })
      : null;
  const close = async () => {
    await stopProcess(worker);
    await stopProcess(web);
    await handle.pool.end();
    dropDatabase(name);
  };
  try {
    await untilHealthy(origin);
  } catch (error) {
    await close();
    throw error;
  }
  return { stack: { origin, handle, worker }, close };
}

/**
 * Playwright sets up the baseURL fixture before any beforeAll hook runs, so each spec file
 * gets its port the first time the fixture asks and the hook starts the server on it.
 */
const origins = new Map<string, Promise<string>>();
const originFor = (file: string) => {
  let origin = origins.get(file);
  if (!origin) {
    origin = freePort().then((port) => `http://127.0.0.1:${port}`);
    origins.set(file, origin);
  }
  return origin;
};

export const test = base.extend<{ baseURL: string }>({
  baseURL: async ({}, provide, testInfo) => provide(await originFor(testInfo.file)),
});
export { expect } from "@playwright/test";

/** Registers hooks that give this spec file its own stack; read the returned object inside tests. */
export function withStack(opts: StackOptions = {}): Stack {
  const stack = {} as Stack;
  let close: (() => Promise<void>) | null = null;
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    const started = await startStack(opts, await originFor(test.info().file));
    close = started.close;
    Object.assign(stack, started.stack);
  });
  test.afterAll(async () => {
    await close?.();
  });
  return stack;
}
