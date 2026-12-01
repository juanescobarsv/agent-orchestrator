import { getLiveRun } from "@orchestrator/engine";
import { z } from "zod";
import { getDb } from "@/server/db";

export const dynamic = "force-dynamic";

const afterSchema = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await ctx.params).id);
  const raw = new URL(req.url).searchParams.get("after");
  const after = afterSchema.safeParse(raw ?? 0);
  if (!after.success) return Response.json({ error: "invalid_after" }, { status: 400 });
  if (!id.success) return Response.json({ error: "not_found" }, { status: 404 });
  const live = await getLiveRun(getDb(), id.data, after.data);
  if (!live) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json(live, { headers: { "cache-control": "no-store" } });
}
