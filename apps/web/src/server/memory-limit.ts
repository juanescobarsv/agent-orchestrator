import { createHash } from "node:crypto";

export const PAGES_PER_MINUTE = 300;

const memory = new Map<string, number>();

export function clientKey(headers: Headers, _secret?: string): string {
  const ip =
    headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  return createHash("sha256").update(ip).digest("hex").slice(0, 32);
}

export function hitMemory(key: string, bucket: string, limit: number): boolean {
  const minute = Math.floor(Date.now() / 60_000);
  for (const k of memory.keys()) if (!k.endsWith(`:${minute}`)) memory.delete(k);
  const id = `${key}:${bucket}:${minute}`;
  const hits = (memory.get(id) ?? 0) + 1;
  if (hits > limit) return false;
  memory.set(id, hits);
  return true;
}

export function resetMemoryLimitForTests(): void {
  memory.clear();
}
