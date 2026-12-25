import { eq, sql } from "drizzle-orm";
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

  it("locks runs in id order, so two resets cannot deadlock", async () => {
    const low = "00000000-0000-4000-8000-000000000001";
    const high = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    // The higher id is first on disk, which is the order an unsorted scan locks in.
    await insertRun(t.db, { id: high, status: "completed" });
    await insertRun(t.db, { id: low, status: "completed" });
    let reset: ReturnType<typeof resetDemo> | undefined;
    await t.db.transaction(async (tx) => {
      await tx.execute(sql`select 1 from runs where id = ${low} for update`);
      reset = resetDemo(t.db);
      await expect
        .poll(async () => {
          const { rows } = await t.db.execute(
            sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
          );
          return rows.length;
        })
        .toBe(1);
      // Waiting for the low id, the reset must not hold the high one yet.
      const free = await t.db.execute(
        sql`select id from runs where id = ${high} for update skip locked`,
      );
      expect(free.rows).toHaveLength(1);
    });
    expect(await reset).toEqual({ deleted: 2 });
  });

  it("is a no-op when only seeded runs remain", async () => {
    expect((await resetDemo(t.db)).deleted).toBe(0);
  });
});
