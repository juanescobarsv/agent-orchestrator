import { resetDemo } from "@orchestrator/engine";
import { getEnv } from "@orchestrator/shared";
import { getDb } from "@/server/db";
import { isSameOrigin } from "@/server/request-guard";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

function isLoopbackHost(req: Request): boolean {
  const host = req.headers.get("host");
  if (!host) return false;
  try {
    return LOOPBACK_HOSTS.has(new URL(`http://${host}`).hostname);
  } catch {
    return false;
  }
}

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const env = getEnv();
  if (env.ENGINE_DRIVER !== "worker" || env.VERCEL) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  if (!isLoopbackHost(req) || !isSameOrigin(req))
    return Response.json({ error: "forbidden" }, { status: 403 });
  return Response.json(await resetDemo(getDb()));
}
