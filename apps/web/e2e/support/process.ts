import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";

export const WEB_DIR = resolve(__dirname, "../..");
export const WORKER_DIR = resolve(WEB_DIR, "../worker");
export const ROOT = resolve(WEB_DIR, "../..");
const DB_ADMIN = resolve(__dirname, "db-admin.mts");

export const withDatabase = (url: string, database: string): string => {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
};

const envFor = (extra: Record<string, string>) => ({
  NODE_ENV: "production" as const,
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  DATABASE_URL_TEST: process.env.DATABASE_URL_TEST,
  ...extra,
});

/** Runs a command to completion and throws when it fails. */
export function run(cmd: string[], cwd: string, env: Record<string, string> = {}): void {
  const [bin, ...args] = cmd;
  const result = spawnSync(bin as string, args, { cwd, stdio: "inherit", env: envFor(env) });
  if (result.status !== 0) throw new Error(`${cmd.join(" ")} failed with ${result.status}`);
}

export const createDatabase = (name: string, template?: string): void =>
  run(["pnpm", "exec", "tsx", DB_ADMIN, "create", name, ...(template ? [template] : [])], WEB_DIR);

export const dropDatabase = (name: string): void =>
  run(["pnpm", "exec", "tsx", DB_ADMIN, "drop", name], WEB_DIR);

/** Starts a long-running child and reports an unexpected exit with the tail of its stderr. */
export function launch(cmd: string[], cwd: string, env: Record<string, string>): ChildProcess {
  const [bin, ...args] = cmd;
  const child: ChildProcess = spawn(bin as string, args, {
    cwd,
    stdio: ["ignore", "ignore", "pipe"],
    env: envFor(env),
  });
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => (stderr = (stderr + chunk.toString()).slice(-2000)));
  child.once("exit", (code, signal) => {
    if (signal === null && code !== 0 && code !== 143 && code !== null) {
      console.error(`${cmd.join(" ")} exited ${code}: ${stderr}`);
    }
  });
  return child;
}

export async function stopProcess(child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((done) => child.once("exit", () => done()));
  child.kill("SIGTERM");
  const killer = setTimeout(() => child.kill("SIGKILL"), 10_000);
  await exited;
  clearTimeout(killer);
}
