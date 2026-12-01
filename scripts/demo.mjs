// `pnpm demo`: needs Docker and Node only. No API keys and no .env file.
// Starts Postgres, migrates, seeds the recorded runs, builds the web app, then serves the app on
// 127.0.0.1 with a worker process and replay AI (synthetic data).
import { spawn, spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dbPort = process.env.PG_PORT ?? "5432";
const port = process.env.DEMO_PORT ?? "3000";
const env = {
  ...process.env,
  PG_PORT: dbPort,
  DATABASE_URL: `postgres://orchestrator:orchestrator@localhost:${dbPort}/orchestrator`,
  AI_PROVIDER: "replay",
  ENGINE_DRIVER: "worker",
};

function fail(msg) {
  console.error(`demo: ${msg}`);
  process.exit(1);
}

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  fail(`Node 22.12+ is required (found ${process.versions.node}).`);
}
if (spawnSync("docker", ["info"], { stdio: "ignore" }).status !== 0) {
  fail("Docker is not running.");
}

function step(label, cmd, args) {
  console.log(`\n==> ${label}`);
  if (spawnSync(cmd, args, { cwd: root, env, stdio: "inherit" }).status !== 0) {
    fail(`step failed: ${label}`);
  }
}

step("Start Postgres", "docker", ["compose", "up", "-d", "--wait", "db"]);
step("Build", "pnpm", ["turbo", "run", "build", "--filter=@orchestrator/web..."]);
step("Migrate", "pnpm", ["db:migrate"]);
step("Seed recorded runs", "pnpm", ["db:seed"]);

console.log(`\n==> Serving http://127.0.0.1:${port} (replay AI, synthetic data). Ctrl+C to stop.`);
console.log("    Stop the database later with: docker compose down");
const children = [
  spawn("pnpm", ["--filter", "@orchestrator/worker", "start"], {
    cwd: root,
    env,
    stdio: "inherit",
  }),
  spawn(
    "pnpm",
    [
      "--filter",
      "@orchestrator/web",
      "exec",
      "next",
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      port,
    ],
    {
      cwd: root,
      env,
      stdio: "inherit",
    },
  ),
];
const stop = (sig) => children.forEach((c) => c.kill(sig));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => stop(sig));
children[1].on("exit", (code) => {
  stop("SIGTERM");
  process.exit(code ?? 0);
});
