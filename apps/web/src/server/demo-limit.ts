import { createHash } from "node:crypto";
import { createDb, hitRateLimit, pruneRateLimit, type DbHandle } from "@orchestrator/engine";
import { getEnv, log } from "@orchestrator/shared";

export const REPLAY_PER_MINUTE = 30;
export const LIVE_PER_MINUTE = 150;

const memory = new Map<string, number>();
let handle: DbHandle | undefined;

export function clientKey(headers: Headers): string {
  const ip =
    headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  return createHash("sha256").update(ip).digest("hex").slice(0, 32);
}

function hitMemory(key: string, bucket: string, limit: number): boolean {
  const minute = Math.floor(Date.now() / 60_000);
  for (const k of memory.keys()) if (!k.endsWith(`:${minute}`)) memory.delete(k);
  const id = `${key}:${bucket}:${minute}`;
  const hits = (memory.get(id) ?? 0) + 1;
  if (hits > limit) return false;
  memory.set(id, hits);
  return true;
}

// The counter needs writes, so it uses its own connection (RATE_LIMIT_DATABASE_URL, a role that may
// write only demo_rate_limit). Without it, or when it fails, a per-instance memory counter applies.
async function allow(key: string, bucket: string, limit: number): Promise<boolean> {
  const url = getEnv().RATE_LIMIT_DATABASE_URL;
  if (url) {
    try {
      handle ??= createDb(url, { max: 2, connectionTimeoutMillis: 2000 });
      if (Math.random() < 0.01) void pruneRateLimit(handle.db).catch(() => undefined);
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
  if (await allow(clientKey(req.headers), bucket, perMinute)) return null;
  return Response.json(
    { error: "rate_limited" },
    { status: 429, headers: { "retry-after": "60", "cache-control": "no-store" } },
  );
}

export function resetDemoLimitForTests(): void {
  memory.clear();
}
