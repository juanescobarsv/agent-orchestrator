import type { Db } from "../db/client";
import { runs, tasks } from "../db/schema";

export async function insertRun(
  db: Db,
  overrides: Partial<typeof runs.$inferInsert> = {},
): Promise<typeof runs.$inferSelect> {
  const [row] = await db
    .insert(runs)
    .values({
      template: "market-analysis",
      corpusVersion: "test-corpus",
      provider: "fake",
      tokenBudget: 1_000_000,
      ...overrides,
    })
    .returning();
  if (!row) throw new Error("insertRun returned no row");
  return row;
}

let taskCounter = 0;

export async function insertTask(
  db: Db,
  runId: string,
  overrides: Partial<typeof tasks.$inferInsert> = {},
): Promise<typeof tasks.$inferSelect> {
  taskCounter += 1;
  const [row] = await db
    .insert(tasks)
    .values({
      runId,
      key: `task-${taskCounter}`,
      role: "researcher",
      spec: {},
      status: "ready",
      maxAttempts: 3,
      tokenBudget: 1_000,
      ...overrides,
    })
    .returning();
  if (!row) throw new Error("insertTask returned no row");
  return row;
}
