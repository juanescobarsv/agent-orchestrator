import { z } from "zod";
import { loadEngineConfig, type EngineConfig } from "./config";
import type { Db } from "./db/client";
import { runs, tasks } from "./db/schema";
import { appendEventTx } from "./events";

const MAX_RUN_TOKEN_BUDGET = 100_000_000;

export const createRunInputSchema = z.object({
  template: z.string().min(1),
  scenarioId: z.string().min(1).nullish(),
  corpusVersion: z.string().min(1),
  provider: z.enum(["replay", "claude-cli", "fake"]),
  tokenBudget: z.number().int().positive().max(MAX_RUN_TOKEN_BUDGET).optional(),
  seeded: z.boolean().optional(),
});
export type CreateRunInput = z.input<typeof createRunInputSchema>;

export async function createRun(
  db: Db,
  input: CreateRunInput,
  config: EngineConfig = loadEngineConfig(),
): Promise<{ runId: string; planTaskId: string }> {
  const parsed = createRunInputSchema.parse(input);
  const tokenBudget = parsed.tokenBudget ?? config.runTokenBudget;
  const scenarioId = parsed.scenarioId ?? null;
  return db.transaction(async (tx) => {
    const [run] = await tx
      .insert(runs)
      .values({
        template: parsed.template,
        scenarioId,
        corpusVersion: parsed.corpusVersion,
        provider: parsed.provider,
        tokenBudget,
        seeded: parsed.seeded ?? false,
      })
      .returning({ id: runs.id });
    if (!run) throw new Error("run insert returned no row");
    const [plan] = await tx
      .insert(tasks)
      .values({
        runId: run.id,
        key: "plan",
        role: "lead",
        spec: { template: parsed.template, scenarioId },
        status: "ready",
        maxAttempts: config.maxAttempts,
        tokenBudget: Math.min(tokenBudget, config.planTokenBudget),
      })
      .returning({ id: tasks.id });
    if (!plan) throw new Error("plan task insert returned no row");
    await appendEventTx(tx, {
      runId: run.id,
      type: "run.created",
      taskId: plan.id,
      payload: {
        template: parsed.template,
        scenarioId,
        provider: parsed.provider,
        corpusVersion: parsed.corpusVersion,
        tokenBudget,
      },
    });
    return { runId: run.id, planTaskId: plan.id };
  });
}
