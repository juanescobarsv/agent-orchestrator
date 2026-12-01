import { ROLES, RUN_STATUSES, TASK_STATUSES, templateSchema } from "@orchestrator/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { checkpoints, events, runs, tasks } from "../db/schema";

export const editContextSchema = z.object({
  run: z.object({
    status: z.enum(RUN_STATUSES),
    provider: z.string(),
    template: templateSchema,
  }),
  task: z.object({
    role: z.enum(ROLES),
    status: z.enum(TASK_STATUSES),
    hasCheckpoint: z.boolean(),
  }),
  editsInRun: z.number().int(),
  history: z.array(
    z.object({
      version: z.number().int(),
      kind: z.string(),
      author: z.string(),
      payload: z.unknown(),
      at: z.date().nullable(),
    }),
  ),
});
export type EditContext = z.infer<typeof editContextSchema>;

export async function getEditContext(
  db: Db,
  runId: string,
  taskKey: string,
): Promise<EditContext | null> {
  const [row] = await db
    .select({ run: runs, task: tasks })
    .from(tasks)
    .innerJoin(runs, eq(runs.id, tasks.runId))
    .where(and(eq(tasks.runId, runId), eq(tasks.key, taskKey)));
  if (!row) return null;
  const [edits] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(checkpoints)
    .innerJoin(tasks, eq(tasks.id, checkpoints.taskId))
    .where(and(eq(tasks.runId, runId), eq(checkpoints.kind, "human_edit")));
  const rows = await db
    .select({
      version: checkpoints.version,
      kind: checkpoints.kind,
      author: checkpoints.author,
      payload: checkpoints.payload,
      at: events.at,
    })
    .from(checkpoints)
    .leftJoin(
      events,
      and(
        eq(events.runId, runId),
        eq(events.taskId, checkpoints.taskId),
        eq(events.type, "finding.edited"),
        sql`(${events.payload}->>'version')::int = ${checkpoints.version}`,
      ),
    )
    .where(eq(checkpoints.taskId, row.task.id))
    .orderBy(asc(checkpoints.version));
  return editContextSchema.parse({
    run: { status: row.run.status, provider: row.run.provider, template: row.run.template },
    task: {
      role: row.task.role,
      status: row.task.status,
      hasCheckpoint: row.task.currentCheckpointId !== null,
    },
    editsInRun: edits?.n ?? 0,
    history: rows,
  });
}
