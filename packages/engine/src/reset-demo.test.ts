import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { events, runs, tasks } from "./db/schema";
import { appendEvent } from "./events";
import { resetDemo } from "./reset-demo";
import { createTestDatabase, type TestDatabase } from "./testing/db-harness";
import { insertRun, insertTask } from "./testing/factories";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);

describe.skipIf(!hasDb)("resetDemo", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase({ max: 4 });
  });
  afterAll(async () => {
    await t?.close();
  });

  it("deletes non-seeded runs with their children and keeps seeded runs untouched", async () => {
    const seeded = await insertRun(t.db, { seeded: true, status: "completed" });
    await insertTask(t.db, seeded.id, { status: "succeeded" });
    await appendEvent(t.db, { runId: seeded.id, type: "run.paused" });
    const live = await insertRun(t.db, { status: "running" });
    const done = await insertRun(t.db, { status: "completed" });
    await insertTask(t.db, live.id);
    await appendEvent(t.db, { runId: live.id, type: "run.paused" });

    const result = await resetDemo(t.db);

    expect(result.deleted).toBe(2);
    const left = (await t.db.select({ id: runs.id }).from(runs)).map((r) => r.id);
    expect(left).toContain(seeded.id);
    expect(left).not.toContain(live.id);
    expect(left).not.toContain(done.id);
    expect(await t.db.select().from(tasks).where(eq(tasks.runId, seeded.id))).toHaveLength(1);
    expect(await t.db.select().from(events).where(eq(events.runId, seeded.id))).toHaveLength(1);
    expect(await t.db.select().from(events).where(eq(events.runId, live.id))).toHaveLength(0);
  });

  it("is a no-op when only seeded runs remain", async () => {
    expect((await resetDemo(t.db)).deleted).toBe(0);
  });
});
