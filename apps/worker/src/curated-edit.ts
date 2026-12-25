import { curatedEditsFor } from "@orchestrator/ai";
import {
  editCheckpoint,
  getEditContext,
  getRunSnapshot,
  pauseRun,
  resumeRun,
  type Db,
} from "@orchestrator/engine";
import type { Finding } from "@orchestrator/shared";

export const EDIT_TASK = "research-1";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function until<T>(read: () => Promise<T | null>, what: string, limitMs = 30 * 60_000) {
  for (const deadline = Date.now() + limitMs; Date.now() < deadline; await sleep(100)) {
    const value = await read();
    if (value !== null) return value;
  }
  throw new Error(`timed out waiting for ${what}`);
}

export const statusOf = async (db: Db, runId: string) =>
  (await getRunSnapshot(db, runId))?.run.status ?? null;

export async function applyCuratedEdit(db: Db, runId: string, template: string, editId: string) {
  const edit = curatedEditsFor(template as "market-analysis", EDIT_TASK).find(
    (e) => e.id === editId,
  );
  if (!edit) throw new Error(`no curated edit ${editId} for ${EDIT_TASK}`);
  await until(async () => {
    const task = (await getRunSnapshot(db, runId))?.tasks.find((t) => t.key === EDIT_TASK);
    return task?.status === "succeeded" ? true : null;
  }, `${EDIT_TASK} to succeed`);
  await pauseRun(db, runId);
  await until(async () => ((await statusOf(db, runId)) === "paused" ? true : null), "pause");
  const context = await getEditContext(db, runId, EDIT_TASK);
  const current = context?.history.at(-1);
  if (!current) throw new Error(`${EDIT_TASK} has no checkpoint`);
  await editCheckpoint(db, {
    runId,
    taskKey: EDIT_TASK,
    baseVersion: current.version,
    payload: edit.apply(current.payload as Finding),
    author: "owner",
  });
  await resumeRun(db, runId);
}
