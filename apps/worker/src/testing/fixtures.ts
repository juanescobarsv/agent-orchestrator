import {
  buildTemplate,
  checkInvariants,
  createTestDatabase,
  dropDatabase,
  outcomeOf,
  uninterruptedOutcome,
  type DagSpec,
  type RunOutcome,
  type TestDatabase,
} from "@orchestrator/engine/testing";
import { expect } from "vitest";
import reference from "../../../../packages/engine/src/testing/reference-dags.json";

export const hasDb = Boolean(process.env.DATABASE_URL_TEST);
export const DAGS = reference as Record<string, DagSpec[]>;
export const TEMPLATES = Object.keys(DAGS);

export async function useTemplateDatabase(): Promise<() => Promise<void>> {
  const url = process.env.DATABASE_URL_TEST;
  if (!url) throw new Error("DATABASE_URL_TEST is not set");
  const name = await buildTemplate(url);
  process.env.AO_TEMPLATE_DB = name;
  return () => dropDatabase(url, name);
}

export async function baselineOf(dag: readonly DagSpec[]): Promise<RunOutcome> {
  const t = await createTestDatabase({ max: 3 });
  try {
    return await uninterruptedOutcome(t.db, dag);
  } finally {
    await t.close();
  }
}

export async function expectConverged(t: TestDatabase, runId: string, baseline: RunOutcome) {
  expect(await checkInvariants(t.db, runId)).toEqual([]);
  expect(await outcomeOf(t.db, runId)).toEqual(baseline);
}

export async function rowsOf<T>(t: TestDatabase, text: string, params: unknown[] = []) {
  return (await t.pool.query(text, params)).rows as T[];
}

export const attemptsOf = (t: TestDatabase, runId: string, key: string) =>
  rowsOf<{ attempt_no: number; status: string; error_code: string | null; ended_at: Date | null }>(
    t,
    `select a.attempt_no, a.status, a.error_code, a.ended_at from attempts a join tasks k on k.id = a.task_id
     where a.run_id = $1 and k.key = $2 order by a.attempt_no`,
    [runId, key],
  );

export const eventsOf = (t: TestDatabase, runId: string, type: string, key?: string) =>
  rowsOf<{ at: Date; payload: Record<string, unknown> }>(
    t,
    `select at, payload from events where run_id = $1 and type = $2 and ($3::text is null or payload->>'key' = $3)
     order by seq`,
    [runId, type, key ?? null],
  );

export const checkpointCount = async (t: TestDatabase, runId: string, key: string) =>
  (
    await rowsOf<{ n: number }>(
      t,
      `select count(*)::int as n from checkpoints c join tasks k on k.id = c.task_id where k.run_id = $1 and k.key = $2`,
      [runId, key],
    )
  )[0]?.n ?? 0;
