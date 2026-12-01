import { sql } from "drizzle-orm";
import type { Db } from "./db/client";

export const DAILY_BUCKETS = ["app", "eval"] as const;
export type DailyBucket = (typeof DAILY_BUCKETS)[number];

export function createDailyGuard(db: Db, bucket: DailyBucket, limit: number) {
  return {
    async reserve(): Promise<boolean> {
      if (limit <= 0) return false;
      const { rows } = await db.execute(sql`
        insert into daily_budget (day, bucket, calls)
        values ((now() at time zone 'utc')::date, ${bucket}, 1)
        on conflict (day, bucket) do update set calls = daily_budget.calls + 1
        where daily_budget.calls < ${limit}
        returning calls`);
      return rows.length === 1;
    },
  };
}
