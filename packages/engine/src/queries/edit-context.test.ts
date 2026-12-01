import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "../testing/db-harness";
import { insertRun, insertTask } from "../testing/factories";
import { checkpoints } from "../db/schema";
import { getEditContext } from "./edit-context";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);

describe.skipIf(!hasDb)("getEditContext", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
  });
  afterAll(async () => {
    await t?.close();
  });

  async function runWithVersions(versions: number) {
    const run = await insertRun(t.db, { status: "paused" });
    const task = await insertTask(t.db, run.id, { key: "r1", status: "succeeded" });
    for (let v = 1; v <= versions; v++) {
      await t.db.insert(checkpoints).values({
        taskId: task.id,
        version: v,
        kind: v === 1 ? "agent_output" : "human_edit",
        author: v === 1 ? "researcher" : "owner",
        payload: { v },
        payloadHash: `h-${run.id}-${v}`,
      });
    }
    return run;
  }

  it("scopes edit count and history to the run and task", async () => {
    const a = await runWithVersions(2);
    const b = await runWithVersions(1);
    const ctxA = await getEditContext(t.db, a.id, "r1");
    const ctxB = await getEditContext(t.db, b.id, "r1");
    expect(ctxA?.editsInRun).toBe(1);
    expect(ctxA?.history.map((h) => h.version)).toEqual([1, 2]);
    expect(ctxB?.editsInRun).toBe(0);
    expect(ctxB?.history.map((h) => h.version)).toEqual([1]);
  });

  it("returns null for an unknown run or a task of another run", async () => {
    const a = await runWithVersions(1);
    const other = await insertRun(t.db);
    await insertTask(t.db, other.id, { key: "only-other" });
    expect(await getEditContext(t.db, "00000000-0000-4000-8000-000000000000", "r1")).toBeNull();
    expect(await getEditContext(t.db, a.id, "only-other")).toBeNull();
  });
});
