import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  demoReadOnlyResponse,
  isBodyTooLarge,
  isDemoAllowed,
  isDemoMode,
  payloadTooLargeResponse,
} from "@/server/demo-guard";
import { allowPage, tooManyRequestsResponse } from "@/server/memory-limit";
import { isLoopbackHost } from "@/server/request-guard";

export function proxy(req: NextRequest) {
  if (!isDemoMode()) {
    // The local app has no login, so it answers only to a loopback host name (ADR-230).
    if (process.env.VERCEL || isLoopbackHost(req.headers)) return NextResponse.next();
    return Response.json(
      { error: "forbidden_host" },
      { status: 403, headers: { "cache-control": "no-store" } },
    );
  }
  if (!isDemoAllowed(req.method, req.nextUrl.pathname, req.headers)) return demoReadOnlyResponse();
  if (isBodyTooLarge(req.headers)) return payloadTooLargeResponse();
  if (!allowPage(req.nextUrl.pathname, req.headers)) return tooManyRequestsResponse();
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next/static/).*)"] };
