import { sql } from "drizzle-orm";
import type { Db } from "./db/client";

/** Counts one hit in the current minute for (ipHash, bucket); false when the limit is already spent. */
export async function hitRateLimit(
  db: Db,
  key: { ipHash: string; bucket: string },
  limitPerMinute: number,
): Promise<boolean> {
  const { rows } = await db.execute(sql`
    insert into demo_rate_limit (ip_hash, bucket, window_start, hits)
    values (${key.ipHash}, ${key.bucket}, date_trunc('minute', now()), 1)
    on conflict (ip_hash, bucket, window_start) do update set hits = demo_rate_limit.hits + 1
    where demo_rate_limit.hits < ${limitPerMinute}
    returning hits`);
  return rows.length === 1;
}

export async function pruneRateLimit(db: Db): Promise<void> {
  await db.execute(sql`delete from demo_rate_limit where window_start < now() - interval '1 hour'`);
}
