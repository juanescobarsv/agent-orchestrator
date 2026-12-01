import { ROLES, validatePlan, type Plan, type PlanIssue } from "@orchestrator/shared";
import { sql } from "drizzle-orm";
import type { EngineConfig } from "./config";
import type { Tx } from "./db/client";
import { runs, taskDeps, tasks } from "./db/schema";
import { appendEventTx } from "./events";

export const PLAN_MIN_TASKS = 6;
export const PLAN_MAX_TASKS = 20;

export class PlanInvalid extends Error {
  constructor(readonly issues: PlanIssue[]) {
    super(`invalid plan: ${issues.map((i) => i.code).join(", ")}`);
    this.name = "PlanInvalid";
  }
}

type PlanningRun = { id: string; template: string; corpusVersion: string; tokenBudget: number };

export async function materializePlan(
  tx: Tx,
  run: PlanningRun,
  planTaskId: string,
  plan: Plan,
  config: EngineConfig,
): Promise<void> {
  const { rows } = await tx.execute<{ tag: string }>(
    sql`select distinct unnest(tags) as tag from documents where corpus_version = ${run.corpusVersion} and template = ${run.template}`,
  );
  const issues = validatePlan(plan, {
    minTasks: PLAN_MIN_TASKS,
    maxTasks: PLAN_MAX_TASKS,
    roles: ROLES,
    scopeTags: rows.map((r) => r.tag),
    runTokenBudget: run.tokenBudget,
  });
  if (issues.length > 0) throw new PlanInvalid(issues);

  const planned = plan.tasks.filter((t) => t.key !== "plan");
  const inserted = await tx
    .insert(tasks)
    .values(
      planned.map((t) => ({
        runId: run.id,
        key: t.key,
        role: t.role,
        spec: {
          objective: t.objective,
          scopeTags: t.scopeTags,
          ...(t.analysisKind === undefined ? {} : { analysisKind: t.analysisKind }),
        },
        status: "blocked",
        maxAttempts: config.maxAttempts,
        tokenBudget: t.tokenBudget,
      })),
    )
    .returning({ id: tasks.id, key: tasks.key });
  const ids = new Map([["plan", planTaskId], ...inserted.map((r) => [r.key, r.id] as const)]);
  const edges = planned.flatMap((t) =>
    t.dependsOn.map((dep) => ({
      runId: run.id,
      taskId: ids.get(t.key) as string,
      dependsOnTaskId: ids.get(dep) as string,
    })),
  );
  await tx.insert(taskDeps).values(edges);
  await tx
    .update(runs)
    .set({ status: "running" })
    .where(sql`${runs.id} = ${run.id} and ${runs.status} = 'planning'`);
  await appendEventTx(tx, {
    runId: run.id,
    type: "plan.created",
    taskId: planTaskId,
    payload: { source: plan.source, tasks: plan.tasks.length },
  });
}
