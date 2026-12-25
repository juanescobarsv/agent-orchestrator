import { createHmac, randomBytes } from "node:crypto";

export const PAGES_PER_MINUTE = 300;

// These keep their own limit in the route, or never reach the database.
const UNCOUNTED = /^\/(api\/replay|api\/runs\/[^/]+\/live|icon\.svg|robots\.txt)$/;

const processSecret = randomBytes(32).toString("hex");
const counts = new Map<string, number>();
let countedMinute = 0;

/** One client can hold a whole IPv6 /64, so the first four groups identify it. */
function network(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return mapped;
  if (!ip.includes(":")) return ip;
  const [head = "", tail] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const zeros = Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0");
  return [...left, ...(tail === undefined ? [] : zeros), ...right]
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":");
}

/** A keyed hash, so stored keys cannot be matched to addresses without the secret. */
export function clientKey(headers: Headers, secret: string = processSecret): string {
  const ip =
    headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  return createHmac("sha256", secret).update(network(ip)).digest("hex").slice(0, 32);
}

export function hitMemory(key: string, bucket: string, limit: number): boolean {
  const minute = Math.floor(Date.now() / 60_000);
  if (minute !== countedMinute) {
    counts.clear();
    countedMinute = minute;
  }
  const id = `${key}:${bucket}`;
  const hits = (counts.get(id) ?? 0) + 1;
  if (hits > limit) return false;
  counts.set(id, hits);
  return true;
}

/** Counted in this instance's memory, so the proxy needs no database connection (ADR-226, ADR-231). */
export function allowPage(pathname: string, headers: Headers): boolean {
  return UNCOUNTED.test(pathname) || hitMemory(clientKey(headers), "page", PAGES_PER_MINUTE);
}

export function tooManyRequestsResponse(): Response {
  return Response.json(
    { error: "rate_limited" },
    { status: 429, headers: { "retry-after": "60", "cache-control": "no-store" } },
  );
}

export function resetMemoryLimitForTests(): void {
  counts.clear();
}
