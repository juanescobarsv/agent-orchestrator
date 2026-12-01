import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseEnv } from "@orchestrator/shared";
import { engineConfigFrom } from "./config";
import { runs } from "./db/schema";
import { hashJson } from "./hash";
import { claim } from "./queue";
import { createRunInputSchema } from "./runs";
import { createTestDatabase, type TestDatabase } from "./testing/db-harness";
import { insertRun, insertTask } from "./testing/factories";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);
const config = engineConfigFrom(parseEnv({}), { leaseMs: 60_000 });

describe("hashJson canonical forms", () => {
  it("distinguishes dates, maps and sets by content", () => {
    expect(hashJson(new Date(0))).not.toBe(hashJson(new Date(1000)));
    expect(hashJson(new Map([["a", 1]]))).not.toBe(hashJson(new Map([["a", 2]])));
    expect(hashJson(new Set([1]))).not.toBe(hashJson(new Set([2])));
    expect(hashJson(new Set([2, 1]))).toBe(hashJson(new Set([1, 2])));
    const ab = new Map([
      ["a", 2],
      ["b", 1],
    ]);
    const ba = new Map([
      ["b", 1],
      ["a", 2],
    ]);
    expect(hashJson(ab)).toBe(hashJson(ba));
  });
});

describe("createRunInput bounds", () => {
  const base = { template: "market-analysis", corpusVersion: "v" };
  it("accepts the known providers and rejects others", () => {
    expect(createRunInputSchema.safeParse({ ...base, provider: "fake" }).success).toBe(true);
    expect(createRunInputSchema.safeParse({ ...base, provider: "api" }).success).toBe(false);
  });
  it("rejects a token budget beyond the integer column", () => {
    const over = { ...base, provider: "fake", tokenBudget: 2 ** 31 };
    expect(createRunInputSchema.safeParse(over).success).toBe(false);
  });
});

describe.skipIf(!hasDb)("claim candidate paging", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase({ max: 10 });
  });
  beforeEach(async () => {
    await t.db.delete(runs);
  });
  afterAll(async () => {
    await t?.close();
  });

  it("reaches a claimable run behind 50 runs that cannot reserve yet", async () => {
    for (let i = 0; i < 50; i++) {
      const blocked = await insertRun(t.db, {
        tokenBudget: 1_000,
        tokensReserved: 900,
        startedAt: new Date(Date.now() - 100_000 + i),
      });
      await insertTask(t.db, blocked.id, { tokenBudget: 500 });
    }
    const open = await insertRun(t.db, { startedAt: new Date() });
    const task = await insertTask(t.db, open.id);
    const claimed = await claim(t.db, "w1", 1, config);
    expect(claimed.map((c) => c.taskId)).toEqual([task.id]);
    const [row] = await t.db.select().from(runs).where(eq(runs.id, open.id));
    expect(row?.tokensReserved).toBe(task.tokenBudget);
  }, 30_000);
});
