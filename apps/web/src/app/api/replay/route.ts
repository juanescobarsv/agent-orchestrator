import { listRuns } from "@orchestrator/engine";
import { z } from "zod";
import { availableScenarios } from "@/components/run/scenarios";
import { getDb } from "@/server/db";
import { demoRateLimit, REPLAY_PER_MINUTE } from "@/server/demo-limit";
import { scrubErrors } from "@/server/safe-route";

export const dynamic = "force-dynamic";

export const REPLAY_MESSAGE =
  "This public demo replays recorded examples only. Pick one of the listed recorded scenarios; nothing runs live.";

const querySchema = z.object({ scenario: z.string().min(1).max(100) });

// Exact match on a recorded scenario id, then the newest recorded run for it. Never calls a model.
export const GET = scrubErrors(async (req: Request) => {
  const limited = await demoRateLimit(req, "replay", REPLAY_PER_MINUTE);
  if (limited) return limited;
  const parsed = querySchema.safeParse({ scenario: new URL(req.url).searchParams.get("scenario") });
  const scenario = parsed.success
    ? availableScenarios("replay").find((s) => s.id === parsed.data.scenario)
    : undefined;
  const run = scenario
    ? (await listRuns(getDb())).find((r) => r.scenarioId === scenario.id)
    : undefined;
  if (!run) {
    return Response.json({ error: "no_recording", message: REPLAY_MESSAGE }, { status: 404 });
  }
  // Relative Location: req.url carries the bound host, not the public one.
  return new Response(null, { status: 303, headers: { location: `/runs/${run.id}?replay=1` } });
});
