"use server";

import { CorpusVersionError, createRun, getCorpusVersion } from "@orchestrator/engine";
import { getEnv } from "@orchestrator/shared";
import { redirect } from "next/navigation";
import { z } from "zod";
import { availableScenarios } from "@/components/run/scenarios";
import { getDb } from "@/server/db";

const startRunSchema = z.object({ scenarioId: z.string().min(1) });

export type StartRunState = { error: string } | null;

export async function startRun(_prev: StartRunState, formData: FormData): Promise<StartRunState> {
  const parsed = startRunSchema.safeParse({ scenarioId: formData.get("scenarioId") });
  const provider = getEnv().AI_PROVIDER;
  const scenario = parsed.success
    ? availableScenarios(provider).find((s) => s.id === parsed.data.scenarioId)
    : undefined;
  if (!scenario) return { error: "Choose one of the listed scenarios." };
  const db = getDb();
  let corpusVersion: string | null;
  try {
    corpusVersion = await getCorpusVersion(db, scenario.template);
  } catch (error) {
    if (error instanceof CorpusVersionError) {
      return { error: "The corpus has more than one version. Reseed it before starting a run." };
    }
    throw error;
  }
  if (!corpusVersion) return { error: "The corpus is not seeded. Run the seed command first." };
  const { runId } = await createRun(db, {
    template: scenario.template,
    scenarioId: scenario.id,
    corpusVersion,
    provider,
    tokenBudget: scenario.runTokenBudget,
  });
  redirect(`/runs/${runId}`);
}
