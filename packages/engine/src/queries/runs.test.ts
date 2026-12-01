import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runs } from "../db/schema";
import { createTestDatabase, type TestDatabase } from "../testing/db-harness";
import { listRuns } from "./runs";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);

describe.skipIf(!hasDb)("listRuns", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
  });
  afterAll(async () => {
    await t?.close();
  });

  it("returns no rows for an empty table", async () => {
    expect(await listRuns(t.db)).toEqual([]);
  });

  it("returns runs newest first with the listed columns", async () => {
    const base = {
      template: "market-analysis",
      corpusVersion: "v1",
      provider: "replay",
      tokenBudget: 1000,
    };
    await t.db.insert(runs).values([
      { ...base, scenarioId: "market-clean", startedAt: new Date("2030-01-01T00:00:00Z") },
      {
        ...base,
        status: "completed",
        tokensUsed: 420,
        estCostUsd: "0.012000",
        startedAt: new Date("2030-01-02T00:00:00Z"),
        endedAt: new Date("2030-01-02T00:01:30Z"),
      },
    ]);
    const rows = await listRuns(t.db);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      status: "completed",
      scenarioId: null,
      tokensUsed: 420,
      estCostUsd: "0.012000",
    });
    expect(rows[1]).toMatchObject({ status: "planning", scenarioId: "market-clean" });
  });
});
