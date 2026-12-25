import { ROLES, RUN_STATUSES, TASK_STATUSES } from "@orchestrator/shared";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db, Tx } from "../db/client";
import { attempts, documents, events, runs, taskDeps, tasks } from "../db/schema";

const taskNodeSchema = z.object({
  key: z.string(),
  role: z.enum(ROLES),
  status: z.enum(TASK_STATUSES),
  attemptNo: z.number().int(),
  maxAttempts: z.number().int(),
  tokenBudget: z.number().int(),
  tokensUsed: z.number().int(),
});

export const runSnapshotSchema = z.object({
  run: z.object({
    id: z.string(),
    template: z.string(),
    scenarioId: z.string().nullable(),
    provider: z.string(),
    status: z.enum(RUN_STATUSES),
    tokenBudget: z.number().int(),
    tokensUsed: z.number().int(),
    planSource: z.enum(["model", "fallback"]).nullable(),
  }),
  tasks: z.array(taskNodeSchema),
  edges: z.array(z.object({ from: z.string(), to: z.string() })),
});

export type TaskNode = z.infer<typeof taskNodeSchema>;
export type RunSnapshot = z.infer<typeof runSnapshotSchema>;

export class CorpusVersionError extends Error {
  constructor(template: string, versions: readonly string[]) {
    super(`template ${template} has ${versions.length} corpus versions: ${versions.join(", ")}`);
    this.name = "CorpusVersionError";
  }
}

export async function getCorpusVersion(db: Db, template: string): Promise<string | null> {
  const rows = await db
    .selectDistinct({ corpusVersion: documents.corpusVersion })
    .from(documents)
    .where(eq(documents.template, template))
    .orderBy(asc(documents.corpusVersion));
  const versions = rows.map((r) => r.corpusVersion);
  if (versions.length > 1) throw new CorpusVersionError(template, versions);
  return versions[0] ?? null;
}

const planPayloadSchema = z.object({ source: z.enum(["model", "fallback"]) });

export async function getRunSnapshot(db: Db | Tx, runId: string): Promise<RunSnapshot | null> {
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  if (!run) return null;
  const taskRows = await db
    .select({
      id: tasks.id,
      key: tasks.key,
      role: tasks.role,
      status: tasks.status,
      attemptNo: tasks.attemptNo,
      maxAttempts: tasks.maxAttempts,
      tokenBudget: tasks.tokenBudget,
      tokensUsed: sql<number>`coalesce(sum(coalesce(${attempts.inputTokens}, 0) + coalesce(${attempts.outputTokens}, 0)), 0)::int`,
    })
    .from(tasks)
    .leftJoin(attempts, eq(attempts.taskId, tasks.id))
    .where(eq(tasks.runId, runId))
    .groupBy(tasks.id)
    .orderBy(asc(tasks.key));
  const keyById = new Map(taskRows.map((r) => [r.id, r.key]));
  const deps = await db.select().from(taskDeps).where(eq(taskDeps.runId, runId));
  const [planEvent] = await db
    .select({ payload: events.payload })
    .from(events)
    .where(and(eq(events.runId, runId), eq(events.type, "plan.created")))
    .orderBy(desc(events.seq))
    .limit(1);
  const source = planEvent ? planPayloadSchema.safeParse(planEvent.payload) : null;
  return runSnapshotSchema.parse({
    run: {
      id: run.id,
      template: run.template,
      scenarioId: run.scenarioId,
      provider: run.provider,
      status: run.status,
      tokenBudget: run.tokenBudget,
      tokensUsed: run.tokensUsed,
      planSource: source?.success ? source.data.source : null,
    },
    tasks: taskRows.map((r) => taskNodeSchema.parse(r)),
    edges: deps.map((d) => ({
      from: keyById.get(d.dependsOnTaskId),
      to: keyById.get(d.taskId),
    })),
  });
}
