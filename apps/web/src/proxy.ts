import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  demoReadOnlyResponse,
  isBodyTooLarge,
  isDemoAllowed,
  isDemoMode,
  payloadTooLargeResponse,
} from "@/server/demo-guard";

export function proxy(req: NextRequest) {
  if (!isDemoMode()) return NextResponse.next();
  if (!isDemoAllowed(req.method, req.nextUrl.pathname, req.headers)) return demoReadOnlyResponse();
  if (isBodyTooLarge(req.headers)) return payloadTooLargeResponse();
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next/static/|_next/image/|favicon\\.ico$).*)"] };
