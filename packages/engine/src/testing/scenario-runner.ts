import { eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { runs } from "../db/schema";
import { drain, materializeDag, type DagSpec } from "./dag-scenario";

export type RunOutcome = {
  status: string;
  tasks: Record<string, { status: string; checkpoints: string[] }>;
};

export async function startScenario(
  db: Db,
  dag: readonly DagSpec[],
  opts: { template?: string; maxAttempts?: number } = {},
): Promise<string> {
  const { run } = await materializeDag(db, dag);
  if (opts.template)
    await db.update(runs).set({ template: opts.template }).where(eq(runs.id, run.id));
  if (opts.maxAttempts) {
    await db.execute(
      sql`update tasks set max_attempts = ${opts.maxAttempts} where run_id = ${run.id}`,
    );
  }
  return run.id;
}

export async function outcomeOf(db: Db, runId: string): Promise<RunOutcome> {
  const [run] = await db.select({ status: runs.status }).from(runs).where(eq(runs.id, runId));
  const { rows } = await db.execute<{ key: string; status: string; checkpoint: string | null }>(sql`
    select t.key, t.status, c.version || ':' || c.payload_hash as checkpoint
    from tasks t left join checkpoints c on c.task_id = t.id
    where t.run_id = ${runId} order by t.key, c.version`);
  const tasks: RunOutcome["tasks"] = {};
  for (const row of rows) {
    const entry = (tasks[row.key] ??= { status: row.status, checkpoints: [] });
    if (row.checkpoint) entry.checkpoints.push(row.checkpoint);
  }
  return { status: run?.status ?? "missing", tasks };
}

export async function uninterruptedOutcome(db: Db, dag: readonly DagSpec[]): Promise<RunOutcome> {
  const runId = await startScenario(db, dag);
  await drain(db);
  return outcomeOf(db, runId);
}

export async function waitUntil<T>(
  probe: () => Promise<T | false>,
  timeoutMs: number,
  what: string,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== false) return value;
    if (Date.now() > deadline)
      throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

export const waitForRunEnd = (db: Db, runId: string, timeoutMs: number) =>
  waitUntil(
    async () => {
      const [run] = await db.select({ endedAt: runs.endedAt }).from(runs).where(eq(runs.id, runId));
      return run?.endedAt ? true : false;
    },
    timeoutMs,
    `run ${runId} to end`,
  );

export async function eventCount(db: Db, runId: string): Promise<number> {
  const { rows } = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from events where run_id = ${runId}`,
  );
  return rows[0]?.n ?? 0;
}
