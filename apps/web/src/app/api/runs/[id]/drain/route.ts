import { getRunSnapshot } from "@orchestrator/engine";
import { getEnv } from "@orchestrator/shared";
import { z } from "zod";
import { getDb } from "@/server/db";
import { isSameOrigin } from "@/server/request-guard";
import { drainRun } from "@/server/runtime";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const notFound = () => Response.json({ error: "not_found" }, { status: 404 });

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (getEnv().ENGINE_DRIVER !== "request") return notFound();
  if (!isSameOrigin(req)) return Response.json({ error: "forbidden" }, { status: 403 });
  const id = z.uuid().safeParse((await ctx.params).id);
  if (!id.success || !(await getRunSnapshot(getDb(), id.data))) return notFound();
  const status = await drainRun(id.data, { signal: req.signal });
  return Response.json({ status });
}
