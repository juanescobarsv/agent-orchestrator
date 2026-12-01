import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";

const WORKER_DIR = fileURLToPath(new URL("../..", import.meta.url));
const ENTRY = fileURLToPath(new URL("./crash-worker.ts", import.meta.url));

export const LEASE_MS = 1_500;

export type SpawnOptions = {
  url: string;
  id: string;
  env?: Record<string, string>;
};

export type WorkerProcess = {
  id: string;
  child: ChildProcess;
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
};

export function spawnWorker(opts: SpawnOptions): WorkerProcess {
  const child = spawn(process.execPath, ["--import", "tsx", ENTRY], {
    cwd: WORKER_DIR,
    stdio: ["ignore", "ignore", "pipe"],
    env: {
      PATH: process.env.PATH,
      DATABASE_URL: opts.url,
      WORKER_ID: opts.id,
      WORKER_CONCURRENCY: "2",
      LEASE_MS: String(LEASE_MS),
      HEARTBEAT_MS: "300",
      POLL_MS: "50",
      ...opts.env,
    },
  });
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
    child.once("exit", (code, signal) => {
      if (signal === null && code !== 0)
        console.error(`worker ${opts.id} exited ${code}: ${stderr}`);
      resolve({ code, signal });
    }),
  );
  return { id: opts.id, child, exited };
}

export async function sigkill(worker: WorkerProcess): Promise<number> {
  worker.child.kill("SIGKILL");
  await worker.exited;
  return Date.now();
}

export async function stop(worker: WorkerProcess): Promise<void> {
  worker.child.kill("SIGTERM");
  await worker.exited;
}

export function keepAlive(opts: Omit<SpawnOptions, "id">, count: number) {
  const live = new Set<WorkerProcess>();
  let stopped = false;
  let serial = 0;
  const start = () => {
    const worker = spawnWorker({ ...opts, id: `sup-${serial++}` });
    live.add(worker);
    void worker.exited.then(() => {
      live.delete(worker);
      if (!stopped) start();
    });
  };
  for (let i = 0; i < count; i++) start();
  return {
    async stop() {
      stopped = true;
      await Promise.all([...live].map(stop));
    },
  };
}
