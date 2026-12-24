import {
  ATTEMPT_STATUSES,
  CHECKPOINT_KINDS,
  ROLES,
  RUN_STATUSES,
  TASK_STATUSES,
  type Citation,
} from "@orchestrator/shared";
import { and, asc, desc, eq, inArray, isNotNull, notExists } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { attempts, checkpoints, documents, passages, runs, taskDeps, tasks } from "../db/schema";

const checkpointViewSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  kind: z.enum(CHECKPOINT_KINDS),
  author: z.string(),
  supersedesId: z.string().nullable(),
  payload: z.unknown(),
});

export const taskDetailSchema = z.object({
  task: z.object({
    key: z.string(),
    role: z.enum(ROLES),
    status: z.enum(TASK_STATUSES),
    attemptNo: z.number().int(),
    maxAttempts: z.number().int(),
  }),
  attempts: z.array(
    z.object({
      attemptNo: z.number().int(),
      status: z.enum(ATTEMPT_STATUSES),
      errorCode: z.string().nullable(),
      workerId: z.string(),
      tokens: z.number().int(),
    }),
  ),
  current: checkpointViewSchema.nullable(),
  versions: z.array(checkpointViewSchema.omit({ payload: true })),
  verdicts: z.unknown().nullable(),
});
export type TaskDetail = z.infer<typeof taskDetailSchema>;

export async function getTaskDetail(
  db: Db,
  runId: string,
  key: string,
): Promise<TaskDetail | null> {
  const [task] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.runId, runId), eq(tasks.key, key)));
  if (!task) return null;
  const attemptRows = await db
    .select()
    .from(attempts)
    .where(and(eq(attempts.runId, runId), eq(attempts.taskId, task.id)))
    .orderBy(asc(attempts.attemptNo));
  const checkpointRows = await db
    .select()
    .from(checkpoints)
    .where(eq(checkpoints.taskId, task.id))
    .orderBy(desc(checkpoints.version));
  const current = checkpointRows.find((c) => c.id === task.currentCheckpointId) ?? null;
  const [critic] =
    task.role === "researcher"
      ? await db
          .select({ payload: checkpoints.payload })
          .from(taskDeps)
          .innerJoin(tasks, eq(tasks.id, taskDeps.taskId))
          .innerJoin(checkpoints, eq(checkpoints.id, tasks.currentCheckpointId))
          .where(
            and(
              eq(taskDeps.runId, runId),
              eq(taskDeps.dependsOnTaskId, task.id),
              eq(tasks.role, "critic"),
            ),
          )
      : [];
  return taskDetailSchema.parse({
    task,
    attempts: attemptRows.map((a) => ({
      ...a,
      tokens: (a.inputTokens ?? 0) + (a.outputTokens ?? 0),
    })),
    current,
    versions: checkpointRows,
    verdicts: critic?.payload ?? null,
  });
}

export const reportViewSchema = z.object({
  run: z.object({ id: z.string(), template: z.string(), status: z.enum(RUN_STATUSES) }),
  report: z.object({ taskKey: z.string(), payload: z.unknown() }).nullable(),
  partial: z.object({
    kept: z.array(
      z.object({ taskKey: z.string(), role: z.enum(ROLES), version: z.number().int() }),
    ),
    errorCode: z.string().nullable(),
  }),
});
export type ReportView = z.infer<typeof reportViewSchema>;

export async function getReportView(db: Db, runId: string): Promise<ReportView | null> {
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  if (!run) return null;
  const [sink] = await db
    .select({ key: tasks.key, payload: checkpoints.payload })
    .from(tasks)
    .innerJoin(checkpoints, eq(checkpoints.id, tasks.currentCheckpointId))
    .where(
      and(
        eq(tasks.runId, runId),
        eq(tasks.role, "synthesizer"),
        eq(tasks.status, "succeeded"),
        notExists(
          db
            .select({ id: taskDeps.taskId })
            .from(taskDeps)
            .where(and(eq(taskDeps.runId, runId), eq(taskDeps.dependsOnTaskId, tasks.id))),
        ),
      ),
    );
  const kept = await db
    .select({ taskKey: tasks.key, role: tasks.role, version: checkpoints.version })
    .from(tasks)
    .innerJoin(checkpoints, eq(checkpoints.id, tasks.currentCheckpointId))
    .where(and(eq(tasks.runId, runId), isNotNull(tasks.currentCheckpointId)))
    .orderBy(asc(tasks.key));
  const [failed] = await db
    .select({ errorCode: attempts.errorCode })
    .from(attempts)
    .where(and(eq(attempts.runId, runId), isNotNull(attempts.errorCode)))
    .orderBy(desc(attempts.startedAt))
    .limit(1);
  return reportViewSchema.parse({
    run: { id: run.id, template: run.template, status: run.status },
    report: sink ? { taskKey: sink.key, payload: sink.payload } : null,
    partial: { kept, errorCode: failed?.errorCode ?? null },
  });
}

export type CitedPassage = { title: string; body: string };

export async function getCitedPassages(
  db: Db,
  runId: string,
  cited: readonly Pick<Citation, "documentId" | "passageId">[],
): Promise<Record<string, CitedPassage>> {
  if (cited.length === 0) return {};
  const [run] = await db
    .select({ corpusVersion: runs.corpusVersion })
    .from(runs)
    .where(eq(runs.id, runId));
  if (!run) return {};
  const wanted = new Set(cited.map((c) => `${c.documentId}/${c.passageId}`));
  const rows = await db
    .select({
      documentId: passages.documentId,
      passageId: passages.passageId,
      body: passages.body,
      title: documents.title,
    })
    .from(passages)
    .innerJoin(
      documents,
      and(
        eq(documents.corpusVersion, passages.corpusVersion),
        eq(documents.id, passages.documentId),
      ),
    )
    .where(
      and(
        eq(passages.corpusVersion, run.corpusVersion),
        inArray(passages.documentId, [...new Set(cited.map((c) => c.documentId))]),
      ),
    );
  return Object.fromEntries(
    rows
      .filter((r) => wanted.has(`${r.documentId}/${r.passageId}`))
      .map((r) => [`${r.documentId}/${r.passageId}`, { title: r.title, body: r.body }]),
  );
}
