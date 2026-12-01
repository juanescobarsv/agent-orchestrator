import { eq } from "drizzle-orm";
import type { Tx } from "./db/client";
import { runs } from "./db/schema";
import { appendEventTx } from "./events";
import { settleRun, skipPending } from "./settle";

export async function stopRun(tx: Tx, runId: string, reason: string): Promise<void> {
  await tx.update(runs).set({ status: "budget_stopped" }).where(eq(runs.id, runId));
  await appendEventTx(tx, { runId, type: "budget.stopped", payload: { scope: "run", reason } });
  await skipPending(tx, runId);
  await settleRun(tx, runId);
}
