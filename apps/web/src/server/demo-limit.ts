import { createDb, hitRateLimit, pruneRateLimit, type DbHandle } from "@orchestrator/engine";
import { getEnv, log } from "@orchestrator/shared";
import { clientKey, hitMemory, tooManyRequestsResponse } from "./memory-limit";

export const REPLAY_PER_MINUTE = 30;
export const LIVE_PER_MINUTE = 150;

let handle: DbHandle | undefined;

// The counter needs writes, so it uses its own connection (RATE_LIMIT_DATABASE_URL, a role that may
// write only demo_rate_limit). Without it, or when it fails, a per-instance memory counter applies.
async function allow(key: string, bucket: string, limit: number): Promise<boolean> {
  const url = getEnv().RATE_LIMIT_DATABASE_URL;
  if (url) {
    try {
      const isFirst = !handle;
      handle ??= createDb(url, { max: 2, connectionTimeoutMillis: 2000 });
      // Every new instance prunes once, so old rows also go when traffic is low.
      if (isFirst || Math.random() < 0.01) void pruneRateLimit(handle.db).catch(() => undefined);
      return await hitRateLimit(handle.db, { ipHash: key, bucket }, limit);
    } catch {
      log.error("rate_limit.db_failed");
    }
  }
  return hitMemory(key, bucket, limit);
}

/** Null when the request may proceed; a 429 otherwise. A no-op outside demo mode. */
export async function demoRateLimit(
  req: Request,
  bucket: string,
  perMinute: number,
): Promise<Response | null> {
  if (!getEnv().PUBLIC_DEMO) return null;
  if (await allow(clientKey(req.headers, getEnv().RATE_LIMIT_DATABASE_URL), bucket, perMinute))
    return null;
  return tooManyRequestsResponse();
}
