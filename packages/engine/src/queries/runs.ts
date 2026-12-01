import { RUN_STATUSES } from "@orchestrator/shared";
import { desc } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { runs } from "../db/schema";

const runListRowSchema = z.object({
  id: z.string(),
  template: z.string(),
  scenarioId: z.string().nullable(),
  provider: z.string(),
  status: z.enum(RUN_STATUSES),
  tokensUsed: z.number(),
  estCostUsd: z.string(),
  startedAt: z.date(),
  endedAt: z.date().nullable(),
});

export type RunListRow = z.infer<typeof runListRowSchema>;

const LIST_LIMIT = 50;

export async function listRuns(db: Db): Promise<RunListRow[]> {
  const rows = await db
    .select({
      id: runs.id,
      template: runs.template,
      scenarioId: runs.scenarioId,
      provider: runs.provider,
      status: runs.status,
      tokensUsed: runs.tokensUsed,
      estCostUsd: runs.estCostUsd,
      startedAt: runs.startedAt,
      endedAt: runs.endedAt,
    })
    .from(runs)
    .orderBy(desc(runs.startedAt))
    .limit(LIST_LIMIT);
  return rows.map((row) => runListRowSchema.parse(row));
}
