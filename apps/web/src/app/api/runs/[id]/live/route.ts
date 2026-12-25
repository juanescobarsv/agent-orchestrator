import { getLiveRun } from "@orchestrator/engine";
import { z } from "zod";
import { getDb } from "@/server/db";
import { demoRateLimit, LIVE_PER_MINUTE } from "@/server/demo-limit";
import { scrubErrors } from "@/server/safe-route";

export const dynamic = "force-dynamic";

// The event sequence column is a 32-bit integer.
const afterSchema = z.coerce.number().int().min(0).max(2_147_483_647);

export const GET = scrubErrors(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const limited = await demoRateLimit(req, "live", LIVE_PER_MINUTE);
  if (limited) return limited;
  const id = z.uuid().safeParse((await ctx.params).id);
  const raw = new URL(req.url).searchParams.get("after");
  const after = afterSchema.safeParse(raw ?? 0);
  if (!after.success) return Response.json({ error: "invalid_after" }, { status: 400 });
  if (!id.success) return Response.json({ error: "not_found" }, { status: 404 });
  const live = await getLiveRun(getDb(), id.data, after.data);
  if (!live) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json(live, { headers: { "cache-control": "no-store" } });
});
