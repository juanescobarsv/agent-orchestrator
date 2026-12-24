const DEMO_READ_ONLY_BODY = { error: "demo_read_only" } as const;

// Deny by default: a request passes only if its method is a safe read AND its path is listed.
// A new route is blocked in demo mode until someone adds it here on purpose.
const READ_PATHS: readonly RegExp[] = [
  /^\/$/,
  /^\/runs\/[^/]+(\/(report|telemetry))?$/,
  /^\/runs\/[^/]+\/tasks\/[^/]+$/,
  /^\/api\/health$/,
  /^\/api\/replay$/,
  /^\/api\/runs\/[^/]+\/live$/,
  /^\/opengraph-image$/,
  /^\/icon\.svg$/,
  /^\/robots\.txt$/,
];

export function isDemoMode(env: Record<string, string | undefined> = process.env): boolean {
  return env.PUBLIC_DEMO === "1";
}

export function isDemoAllowed(method: string, pathname: string, headers: Headers): boolean {
  if (method !== "GET" && method !== "HEAD") return false;
  // A server action is always a POST, but refuse the marker header on any method as well.
  if (headers.has("next-action")) return false;
  return READ_PATHS.some((p) => p.test(pathname));
}

export function demoReadOnlyResponse(): Response {
  return Response.json(DEMO_READ_ONLY_BODY, {
    status: 403,
    headers: { "cache-control": "no-store" },
  });
}

export const MAX_BODY_BYTES = 1024;

export function isBodyTooLarge(headers: Headers): boolean {
  const length = Number(headers.get("content-length") ?? 0);
  return !(length <= MAX_BODY_BYTES);
}

export function payloadTooLargeResponse(): Response {
  return Response.json(
    { error: "payload_too_large" },
    { status: 413, headers: { "cache-control": "no-store" } },
  );
}
