import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedCorpus } from "../corpus-store";
import type { Db } from "../db/client";
import { attempts, checkpoints, taskDeps, tasks } from "../db/schema";
import { createTestDatabase, type TestDatabase } from "../testing/db-harness";
import { insertRun, insertTask } from "../testing/factories";
import { getCitedPassages, getReportView, getTaskDetail } from "./handoffs";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);

async function withCheckpoint(
  db: Db,
  taskId: string,
  payload: unknown,
  version = 1,
  kind: "agent_output" | "human_edit" = "agent_output",
) {
  const [cp] = await db
    .insert(checkpoints)
    .values({ taskId, version, kind, author: "x", payload, payloadHash: `h${version}${taskId}` })
    .returning();
  await db
    .update(tasks)
    .set({ currentCheckpointId: cp?.id as string })
    .where(eq(tasks.id, taskId));
  return cp;
}

describe.skipIf(!hasDb)("handoff queries", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
  });
  afterAll(async () => {
    await t?.close();
  });

  it("getTaskDetail returns only the requested run's task, attempts and checkpoints", async () => {
    const a = await insertRun(t.db);
    const b = await insertRun(t.db);
    const ta = await insertTask(t.db, a.id, { key: "research-1", status: "succeeded" });
    const tb = await insertTask(t.db, b.id, { key: "research-1", status: "succeeded" });
    await withCheckpoint(t.db, ta.id, { marker: "run-a" });
    await withCheckpoint(t.db, tb.id, { marker: "run-b" });
    await t.db.insert(attempts).values({
      taskId: tb.id,
      runId: b.id,
      attemptNo: 1,
      workerId: "w-b",
      status: "failed",
      errorCode: "timeout",
    });
    const detail = await getTaskDetail(t.db, a.id, "research-1");
    expect(detail?.current?.payload).toEqual({ marker: "run-a" });
    expect(detail?.attempts).toEqual([]);
    expect(detail?.versions).toHaveLength(1);
    const other = await getTaskDetail(t.db, b.id, "research-1");
    expect(other?.attempts.map((x) => x.workerId)).toEqual(["w-b"]);
    expect(await getTaskDetail(t.db, a.id, "missing")).toBeNull();
  });

  it("getTaskDetail lists versions newest first and the critic verdicts of a researcher", async () => {
    const run = await insertRun(t.db);
    const research = await insertTask(t.db, run.id, { key: "research-1", status: "succeeded" });
    const critic = await insertTask(t.db, run.id, {
      key: "critic-1",
      role: "critic",
      status: "succeeded",
    });
    await t.db
      .insert(taskDeps)
      .values({ runId: run.id, taskId: critic.id, dependsOnTaskId: research.id });
    await withCheckpoint(t.db, research.id, { v: 1 }, 1);
    await withCheckpoint(t.db, research.id, { v: 2 }, 2, "human_edit");
    await withCheckpoint(t.db, critic.id, { verdicts: [] });
    const detail = await getTaskDetail(t.db, run.id, "research-1");
    expect(detail?.versions.map((v) => [v.version, v.kind])).toEqual([
      [2, "human_edit"],
      [1, "agent_output"],
    ]);
    expect(detail?.current?.version).toBe(2);
    expect(detail?.verdicts).toEqual({ verdicts: [] });
  });

  it("getReportView returns each run's own sink report", async () => {
    const a = await insertRun(t.db, { status: "completed" });
    const b = await insertRun(t.db, { status: "completed" });
    for (const [run, marker] of [
      [a, "A"],
      [b, "B"],
    ] as const) {
      const mid = await insertTask(t.db, run.id, {
        key: "synth-1",
        role: "synthesizer",
        status: "succeeded",
      });
      const sink = await insertTask(t.db, run.id, {
        key: "synth-2",
        role: "synthesizer",
        status: "succeeded",
      });
      await t.db
        .insert(taskDeps)
        .values({ runId: run.id, taskId: sink.id, dependsOnTaskId: mid.id });
      await withCheckpoint(t.db, mid.id, { marker: `mid-${marker}` });
      await withCheckpoint(t.db, sink.id, { marker });
    }
    const viewA = await getReportView(t.db, a.id);
    expect(viewA?.report).toEqual({ taskKey: "synth-2", payload: { marker: "A" } });
    expect((await getReportView(t.db, b.id))?.report?.payload).toEqual({ marker: "B" });
    expect(viewA?.partial.kept.map((k) => k.taskKey)).toEqual(["synth-1", "synth-2"]);
    expect(await getReportView(t.db, crypto.randomUUID())).toBeNull();
  });

  it("getReportView has no report for a stopped run and keeps only that run's checkpoints and error", async () => {
    const stopped = await insertRun(t.db, { status: "budget_stopped" });
    const other = await insertRun(t.db, { status: "failed" });
    const r = await insertTask(t.db, stopped.id, { key: "research-1", status: "succeeded" });
    await insertTask(t.db, stopped.id, {
      key: "synth-1",
      role: "synthesizer",
      status: "budget_stopped",
    });
    const o = await insertTask(t.db, other.id, { key: "research-9", status: "succeeded" });
    await withCheckpoint(t.db, r.id, { v: 1 });
    await withCheckpoint(t.db, o.id, { v: 1 });
    await t.db.insert(attempts).values({
      taskId: r.id,
      runId: stopped.id,
      attemptNo: 1,
      workerId: "w",
      status: "budget_stopped",
      errorCode: "budget_exceeded",
    });
    await t.db.insert(attempts).values({
      taskId: o.id,
      runId: other.id,
      attemptNo: 1,
      workerId: "w",
      status: "failed",
      errorCode: "timeout",
    });
    const view = await getReportView(t.db, stopped.id);
    expect(view?.report).toBeNull();
    expect(view?.partial.kept).toEqual([{ taskKey: "research-1", role: "researcher", version: 1 }]);
    expect(view?.partial.errorCode).toBe("budget_exceeded");
  });

  it("getCitedPassages resolves against the run's own corpus version", async () => {
    for (const [version, body] of [
      ["cv-a", "alpha body"],
      ["cv-b", "beta body"],
    ] as const) {
      await seedCorpus(t.db, {
        template: "market-analysis",
        corpusVersion: version,
        documents: [
          {
            id: "d1",
            title: `title ${version}`,
            kind: "k",
            tags: [],
            passages: [
              { id: "p1", body },
              { id: "p2", body: "other" },
            ],
          },
        ],
      });
    }
    const a = await insertRun(t.db, { corpusVersion: "cv-a" });
    const b = await insertRun(t.db, { corpusVersion: "cv-b" });
    const cited = [
      { documentId: "d1", passageId: "p1" },
      { documentId: "d1", passageId: "nope" },
    ];
    expect(await getCitedPassages(t.db, a.id, cited)).toEqual({
      "d1/p1": { title: "title cv-a", body: "alpha body" },
    });
    expect((await getCitedPassages(t.db, b.id, cited))["d1/p1"]?.body).toBe("beta body");
    expect(await getCitedPassages(t.db, a.id, [])).toEqual({});
  });
});
