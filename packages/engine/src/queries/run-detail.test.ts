import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "../testing/db-harness";
import { insertRun, insertTask } from "../testing/factories";
import { taskDeps } from "../db/schema";
import { createRun } from "../runs";
import { appendEventTx } from "../events";
import { seedCorpus } from "../corpus-store";
import { CorpusVersionError, getCorpusVersion, getRunSnapshot } from "./run-detail";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);

describe.skipIf(!hasDb)("getRunSnapshot", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
  });
  afterAll(async () => {
    await t?.close();
  });

  it("finds the seeded corpus version for a template", async () => {
    expect(await getCorpusVersion(t.db, "market-analysis")).toBeNull();
    await seedCorpus(t.db, {
      template: "market-analysis",
      corpusVersion: "v-test",
      documents: [
        { id: "d1", title: "t", kind: "k", tags: [], passages: [{ id: "p1", body: "b" }] },
      ],
    });
    expect(await getCorpusVersion(t.db, "market-analysis")).toBe("v-test");
    expect(await getCorpusVersion(t.db, "vendor-audit")).toBeNull();
  });

  it("returns null for an unknown run", async () => {
    expect(await getRunSnapshot(t.db, crypto.randomUUID())).toBeNull();
  });

  it("shows only the plan task while planning", async () => {
    const { runId } = await createRun(t.db, {
      template: "market-analysis",
      scenarioId: "market-demo",
      corpusVersion: "c1",
      provider: "fake",
    });
    const snap = await getRunSnapshot(t.db, runId);
    expect(snap?.run.status).toBe("planning");
    expect(snap?.run.scenarioId).toBe("market-demo");
    expect(snap?.tasks.map((x) => x.key)).toEqual(["plan"]);
    expect(snap?.edges).toEqual([]);
    expect(snap?.run.planSource).toBeNull();
  });

  it("returns tasks, edges, token sums and the plan source", async () => {
    const run = await insertRun(t.db);
    const plan = await insertTask(t.db, run.id, { key: "plan", role: "lead", status: "succeeded" });
    const r1 = await insertTask(t.db, run.id, { key: "r1", status: "failed", attemptNo: 2 });
    await t.db.insert(taskDeps).values({ runId: run.id, taskId: r1.id, dependsOnTaskId: plan.id });
    await t.pool.query(
      `insert into attempts (task_id, run_id, attempt_no, worker_id, status, input_tokens, output_tokens, started_at, ended_at)
       values ($1, $2, 1, 'w', 'failed', 100, 50, now(), now()), ($1, $2, 2, 'w', 'failed', 10, 5, now(), now())`,
      [r1.id, run.id],
    );
    await t.db.transaction((tx) =>
      appendEventTx(tx, { runId: run.id, type: "plan.created", payload: { source: "fallback" } }),
    );
    const snap = await getRunSnapshot(t.db, run.id);
    expect(snap?.run.planSource).toBe("fallback");
    expect(snap?.edges).toEqual([{ from: "plan", to: "r1" }]);
    const row = snap?.tasks.find((x) => x.key === "r1");
    expect(row).toMatchObject({
      status: "failed",
      attemptNo: 2,
      tokensUsed: 165,
      role: "researcher",
    });
  });

  it("keeps tasks, edges and plan source scoped to the requested run", async () => {
    const a = await insertRun(t.db);
    const b = await insertRun(t.db);
    const aPlan = await insertTask(t.db, a.id, { key: "plan", role: "lead", status: "succeeded" });
    const aOnly = await insertTask(t.db, a.id, { key: "only-a" });
    const bPlan = await insertTask(t.db, b.id, { key: "plan", role: "lead", status: "succeeded" });
    const bOnly = await insertTask(t.db, b.id, { key: "only-b" });
    await t.db.insert(taskDeps).values([
      { runId: a.id, taskId: aOnly.id, dependsOnTaskId: aPlan.id },
      { runId: b.id, taskId: bOnly.id, dependsOnTaskId: bPlan.id },
    ]);
    await t.db.transaction((tx) =>
      appendEventTx(tx, { runId: a.id, type: "plan.created", payload: { source: "model" } }),
    );
    await t.db.transaction((tx) =>
      appendEventTx(tx, { runId: b.id, type: "plan.created", payload: { source: "fallback" } }),
    );
    const snap = await getRunSnapshot(t.db, a.id);
    expect(snap?.tasks.map((x) => x.key)).toEqual(["only-a", "plan"]);
    expect(snap?.edges).toEqual([{ from: "plan", to: "only-a" }]);
    expect(snap?.run.planSource).toBe("model");
  });

  it("reports the plan source of the latest plan.created event", async () => {
    const run = await insertRun(t.db);
    await insertTask(t.db, run.id, { key: "plan", role: "lead", status: "succeeded" });
    await t.db.transaction((tx) =>
      appendEventTx(tx, { runId: run.id, type: "plan.created", payload: { source: "fallback" } }),
    );
    await t.db.transaction((tx) =>
      appendEventTx(tx, { runId: run.id, type: "plan.created", payload: { source: "model" } }),
    );
    expect((await getRunSnapshot(t.db, run.id))?.run.planSource).toBe("model");
  });

  it("returns a typed error when a template has more than one corpus version", async () => {
    const doc = { id: "d1", title: "t", kind: "k", tags: [], passages: [{ id: "p1", body: "b" }] };
    await seedCorpus(t.db, { template: "vendor-audit", corpusVersion: "v1", documents: [doc] });
    await seedCorpus(t.db, {
      template: "vendor-audit",
      corpusVersion: "v2",
      documents: [{ ...doc, id: "d2" }],
    });
    await expect(getCorpusVersion(t.db, "vendor-audit")).rejects.toBeInstanceOf(CorpusVersionError);
  });
});
