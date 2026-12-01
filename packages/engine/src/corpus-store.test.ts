import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedCorpus, type CorpusInput } from "./corpus-store";
import { createTestDatabase, type TestDatabase } from "./testing/db-harness";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);

const corpus: CorpusInput = {
  template: "market-analysis",
  corpusVersion: "test-version",
  documents: [
    {
      id: "d01",
      title: "One",
      kind: "survey",
      tags: ["pricing"],
      passages: [
        { id: "p1", body: "a" },
        { id: "p2", body: "b" },
      ],
    },
    {
      id: "d02",
      title: "Two",
      kind: "survey",
      tags: ["supply"],
      passages: [{ id: "p1", body: "c" }],
    },
  ],
};

describe.skipIf(!hasDb)("seedCorpus", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
  });
  afterAll(async () => {
    await t?.close();
  });

  const count = async (table: string) =>
    Number((await t.pool.query(`select count(*) from ${table}`)).rows[0].count);

  it("inserts every document and passage once, then inserts 0 rows", async () => {
    expect(await seedCorpus(t.db, corpus)).toEqual({ documents: 2, passages: 3 });
    expect([await count("documents"), await count("passages")]).toEqual([2, 3]);
    expect(await seedCorpus(t.db, corpus)).toEqual({ documents: 0, passages: 0 });
    expect([await count("documents"), await count("passages")]).toEqual([2, 3]);
  });

  it("keeps a second corpus version alongside the first", async () => {
    expect(await seedCorpus(t.db, { ...corpus, corpusVersion: "other-version" })).toEqual({
      documents: 2,
      passages: 3,
    });
  });
});
