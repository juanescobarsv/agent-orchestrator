import { resetDemo } from "@orchestrator/engine";
import { getEnv } from "@orchestrator/shared";
import { getDb } from "@/server/db";
import { isLoopbackHost, isSameOrigin } from "@/server/request-guard";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const env = getEnv();
  if (env.ENGINE_DRIVER !== "worker" || env.VERCEL) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  if (!isLoopbackHost(req.headers) || !isSameOrigin(req))
    return Response.json({ error: "forbidden" }, { status: 403 });
  return Response.json(await resetDemo(getDb()));
}
