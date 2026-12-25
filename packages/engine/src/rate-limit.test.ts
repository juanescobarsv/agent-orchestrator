import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hitRateLimit, pruneRateLimit } from "./rate-limit";
import { createTestDatabase, type TestDatabase } from "./testing/db-harness";

describe.skipIf(!process.env.DATABASE_URL_TEST)("hitRateLimit", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase({ max: 8 });
  });
  afterAll(async () => {
    await t?.close();
  });

  /** The window follows the database clock, so hits that straddle a minute are counted again. */
  async function withinOneMinute<T>(hits: () => Promise<T>): Promise<T> {
    const minute = async () =>
      String((await t.pool.query("select date_trunc('minute', now())::text as m")).rows[0].m);
    for (;;) {
      await t.pool.query("delete from demo_rate_limit");
      const before = await minute();
      const result = await hits();
      if ((await minute()) === before) return result;
    }
  }

  it("allows exactly the limit under concurrency, then refuses, per ip and per bucket", async () => {
    const hit = (ipHash: string, bucket = "replay") => hitRateLimit(t.db, { ipHash, bucket }, 5);
    const got = await withinOneMinute(async () => ({
      first: await Promise.all(Array.from({ length: 12 }, () => hit("a"))),
      over: await hit("a"),
      otherIp: await hit("b"),
      otherBucket: await hit("a", "live"),
    }));
    expect(got.first.filter(Boolean)).toHaveLength(5);
    expect(got).toMatchObject({ over: false, otherIp: true, otherBucket: true });
  });

  it("prunes windows older than an hour and keeps the current one", async () => {
    await t.pool.query(
      "insert into demo_rate_limit (ip_hash, bucket, window_start, hits) values ('old','x', now() - interval '2 hours', 1)",
    );
    await hitRateLimit(t.db, { ipHash: "new", bucket: "x" }, 5);
    await pruneRateLimit(t.db);
    const { rows } = await t.pool.query("select ip_hash from demo_rate_limit where bucket = 'x'");
    expect(rows.map((r) => r.ip_hash)).toEqual(["new"]);
  });
});
