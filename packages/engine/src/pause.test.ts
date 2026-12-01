import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { commitSuccess } from "./commit";
import { attempts, events, runs, tasks } from "./db/schema";
import { RunRejection } from "./errors";
import { pauseRun, resumeRun } from "./pause";
import { claim } from "./queue";
import { raceN } from "./testing/race";
import {
  drain,
  materializeDag,
  payloadFor,
  PROMPT_VERSION,
  scenarioConfig,
  taskRows,
  type DagSpec,
} from "./testing/dag-scenario";
import { createTestDatabase, type TestDatabase } from "./testing/db-harness";
import { taskInputHash } from "./input-hash";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);

const chain: DagSpec[] = [
  { key: "a", role: "researcher", dependsOn: [] },
  { key: "b", role: "researcher", dependsOn: [] },
  { key: "c", role: "analyst", dependsOn: ["a", "b"] },
];

describe.skipIf(!hasDb)("pause and resume", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase({ max: 12 });
  });
  beforeEach(async () => {
    await t.db.delete(runs);
  });
  afterAll(async () => {
    await t?.close();
  });

  const types = async (runId: string) =>
    (await t.db.select().from(events).where(eq(events.runId, runId)).orderBy(asc(events.seq))).map(
      (e) => e.type,
    );
  const status = async (runId: string) =>
    (await t.db.select().from(runs).where(eq(runs.id, runId)))[0]?.status;

  it("pauses a running run with nothing in flight straight to paused", async () => {
    const { run } = await materializeDag(t.db, chain);
    expect(await pauseRun(t.db, run.id)).toEqual({ status: "paused" });
    expect(await status(run.id)).toBe("paused");
    expect(await types(run.id)).toEqual(["run.pause_requested", "run.paused"]);
  });

  it("goes to pausing while an attempt is in flight and pauses when it commits", async () => {
    const { run } = await materializeDag(t.db, chain);
    const [first] = await claim(t.db, "w1", 1, scenarioConfig);
    if (!first) throw new Error("no claim");
    expect(await pauseRun(t.db, run.id)).toEqual({ status: "pausing" });
    expect(await types(run.id)).not.toContain("run.paused");
    await commitSuccess(
      t.db,
      { taskId: first.taskId, runId: run.id, workerId: "w1", attemptNo: 1 },
      {
        payload: payloadFor("researcher", first.key),
        usage: { inputTokens: 1, outputTokens: 1, cachedTokens: 0, costUsd: 0, model: "m" },
        inputHash: await taskInputHash(t.db, first.taskId, PROMPT_VERSION),
      },
    );
    expect(await status(run.id)).toBe("paused");
    expect((await types(run.id)).filter((e) => e === "run.paused")).toHaveLength(1);
  });

  it("rejects every other status with a typed error", async () => {
    for (const from of ["planning", "paused", "pausing", "completed", "failed", "budget_stopped"]) {
      const { run } = await materializeDag(t.db, chain);
      await t.db.update(runs).set({ status: from }).where(eq(runs.id, run.id));
      const err = await pauseRun(t.db, run.id).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(RunRejection);
      expect((err as RunRejection).code).toBe("invalid_status");
      expect(await status(run.id)).toBe(from);
    }
  });

  it("claims nothing between pause_requested and resumed, and claims after", async () => {
    const control = await materializeDag(t.db, chain);
    const paused = await materializeDag(t.db, chain);
    await pauseRun(t.db, paused.run.id);
    const claimedKeys = async (runId: string) =>
      (await claim(t.db, "w1", 10, scenarioConfig)).filter((c) => c.runId === runId);
    expect((await claimedKeys(control.run.id)).length).toBeGreaterThan(0);
    expect(await claimedKeys(paused.run.id)).toHaveLength(0);
    expect(await types(paused.run.id)).not.toContain("task.claimed");
    await resumeRun(t.db, paused.run.id);
    expect((await claimedKeys(paused.run.id)).length).toBeGreaterThan(0);
  });

  it("resumes from pausing or paused once, and a repeat writes nothing", async () => {
    const { run } = await materializeDag(t.db, chain);
    await claim(t.db, "w1", 1, scenarioConfig);
    await pauseRun(t.db, run.id);
    expect(await status(run.id)).toBe("pausing");
    expect(await resumeRun(t.db, run.id)).toEqual({ resumed: true });
    expect(await resumeRun(t.db, run.id)).toEqual({ resumed: false });
    expect((await types(run.id)).filter((e) => e === "run.resumed")).toHaveLength(1);
    await t.db.update(runs).set({ status: "paused" }).where(eq(runs.id, run.id));
    expect(await resumeRun(t.db, run.id)).toEqual({ resumed: true });
    expect(await status(run.id)).toBe("running");
  });

  it("rejects resume of a finished or planning run", async () => {
    const { run } = await materializeDag(t.db, chain);
    await t.db.update(runs).set({ status: "completed" }).where(eq(runs.id, run.id));
    await expect(resumeRun(t.db, run.id)).rejects.toBeInstanceOf(RunRejection);
  });

  it("10 concurrent resumes write exactly one run.resumed", async () => {
    const { run } = await materializeDag(t.db, chain);
    await pauseRun(t.db, run.id);
    await raceN(10, () => resumeRun(t.db, run.id));
    expect((await types(run.id)).filter((e) => e === "run.resumed")).toHaveLength(1);
    expect(await status(run.id)).toBe("running");
  });

  it("retries an attempt whose lease expired during the drain and ends like an uninterrupted run", async () => {
    const baseline = await materializeDag(t.db, chain);
    await drain(t.db);
    const expected = new Map((await taskRows(t.db, baseline.run.id)).map((r) => [r.key, r.status]));

    const { run, idOf } = await materializeDag(t.db, chain);
    const [first] = (await claim(t.db, "w1", 1, scenarioConfig)).filter((c) => c.runId === run.id);
    if (!first) throw new Error("no claim");
    expect(await pauseRun(t.db, run.id)).toEqual({ status: "pausing" });
    await t.db
      .update(tasks)
      .set({ leaseExpiresAt: sql`now() - interval '1 second'` })
      .where(eq(tasks.id, first.taskId));
    await claim(t.db, "w2", 1, scenarioConfig);
    expect(await status(run.id)).toBe("paused");

    await raceN(2, () => resumeRun(t.db, run.id));
    expect((await types(run.id)).filter((e) => e === "run.resumed")).toHaveLength(1);
    await t.db
      .update(tasks)
      .set({ runAfter: sql`now()` })
      .where(eq(tasks.runId, run.id));
    await drain(t.db, "w2");

    const rows = await taskRows(t.db, run.id);
    expect(new Map(rows.map((r) => [r.key, r.status]))).toEqual(expected);
    const retried = await t.db
      .select()
      .from(attempts)
      .where(eq(attempts.taskId, idOf(first.key)))
      .orderBy(asc(attempts.attemptNo));
    expect(retried.map((a) => a.status)).toEqual(["abandoned", "succeeded"]);
    expect(await status(run.id)).toBe("completed");
  });
});
