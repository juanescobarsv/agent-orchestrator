"use server";

import {
  CorpusVersionError,
  createRun,
  getCorpusVersion,
  pauseRun,
  resumeRun,
  RunRejection,
  type Db,
  type RejectionCode,
} from "@orchestrator/engine";
import { getEnv, type RunStatus } from "@orchestrator/shared";
import { redirect } from "next/navigation";
import { z } from "zod";
import { availableScenarios } from "@/components/run/scenarios";
import { getDb } from "@/server/db";

const startRunSchema = z.object({ scenarioId: z.string().min(1) });

export type StartRunState = { error: string } | null;
export type ControlResult = { status: RunStatus } | { error: string };

const REJECTION_MESSAGES: Record<RejectionCode, string> = {
  invalid_status: "The run is not in a state that allows this action.",
  invalid_task: "That task cannot be changed.",
  invalid_payload: "The request was not valid.",
  not_found: "This run does not exist.",
  edit_limit: "This run allows no more edits.",
  conflict: "This changed in the meantime. Reload the page and try again.",
};

async function control(
  runId: unknown,
  act: (db: Db, id: string) => Promise<RunStatus>,
): Promise<ControlResult> {
  const id = z.uuid().safeParse(runId);
  if (!id.success) return { error: REJECTION_MESSAGES.not_found };
  try {
    return { status: await act(getDb(), id.data) };
  } catch (error) {
    if (error instanceof RunRejection) return { error: REJECTION_MESSAGES[error.code] };
    throw error;
  }
}

export async function pauseRunAction(runId: string): Promise<ControlResult> {
  return control(runId, async (db, id) => (await pauseRun(db, id)).status);
}

export async function resumeRunAction(runId: string): Promise<ControlResult> {
  return control(runId, async (db, id) => {
    await resumeRun(db, id);
    return "running";
  });
}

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
