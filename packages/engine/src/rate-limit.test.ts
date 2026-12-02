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

  it("allows exactly the limit under concurrency, then refuses, per ip and per bucket", async () => {
    const hit = (ipHash: string, bucket = "replay") => hitRateLimit(t.db, { ipHash, bucket }, 5);
    const first = await Promise.all(Array.from({ length: 12 }, () => hit("a")));
    expect(first.filter(Boolean)).toHaveLength(5);
    expect(await hit("a")).toBe(false);
    expect(await hit("b")).toBe(true);
    expect(await hit("a", "live")).toBe(true);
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
