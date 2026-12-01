import type { Role } from "@orchestrator/shared";
import { and, asc, eq } from "drizzle-orm";
import type { Db, Tx } from "./db/client";
import { checkpoints, runs, taskDeps, tasks } from "./db/schema";
import { hashJson } from "./hash";

export type InputHashParts = {
  promptVersion: string;
  spec: unknown;
  corpusVersion: string;
  dependencies: { key: string; payloadHash: string }[];
};

export type InputHashMismatch = { taskKey: string; stored: string | null; expected: string };

export function computeInputHash(parts: InputHashParts): string {
  const dependencies = [...parts.dependencies]
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map((d) => [d.key, d.payloadHash]);
  return hashJson({
    promptVersion: parts.promptVersion,
    spec: parts.spec,
    corpusVersion: parts.corpusVersion,
    dependencies,
  });
}

export async function taskInputHash(
  db: Db | Tx,
  taskId: string,
  promptVersionOf: (role: Role) => string,
): Promise<string> {
  const [row] = await db
    .select({ spec: tasks.spec, role: tasks.role, corpusVersion: runs.corpusVersion })
    .from(tasks)
    .innerJoin(runs, eq(runs.id, tasks.runId))
    .where(eq(tasks.id, taskId));
  if (!row) throw new Error(`task ${taskId} not found`);
  const dependencies = await db
    .select({ key: tasks.key, payloadHash: checkpoints.payloadHash })
    .from(taskDeps)
    .innerJoin(tasks, eq(tasks.id, taskDeps.dependsOnTaskId))
    .innerJoin(checkpoints, eq(checkpoints.id, tasks.currentCheckpointId))
    .where(eq(taskDeps.taskId, taskId));
  return computeInputHash({
    promptVersion: promptVersionOf(row.role as Role),
    spec: row.spec,
    corpusVersion: row.corpusVersion,
    dependencies,
  });
}

export async function auditInputHashes(
  db: Db,
  runId: string,
  promptVersionOf: (role: Role) => string,
): Promise<InputHashMismatch[]> {
  const rows = await db
    .select({ id: tasks.id, key: tasks.key, stored: checkpoints.inputHash })
    .from(tasks)
    .innerJoin(checkpoints, eq(checkpoints.id, tasks.currentCheckpointId))
    .where(and(eq(tasks.runId, runId), eq(tasks.status, "succeeded")))
    .orderBy(asc(tasks.key));
  const mismatches: InputHashMismatch[] = [];
  for (const row of rows) {
    const expected = await taskInputHash(db, row.id, promptVersionOf);
    if (row.stored !== expected)
      mismatches.push({ taskKey: row.key, stored: row.stored, expected });
  }
  return mismatches;
}
