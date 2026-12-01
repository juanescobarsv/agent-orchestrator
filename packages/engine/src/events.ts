import type { EventType } from "@orchestrator/shared";
import { eq, sql } from "drizzle-orm";
import { lockRun, type Db, type Tx } from "./db/client";
import { events, runs } from "./db/schema";

export type NewEvent = {
  runId: string;
  type: EventType;
  taskId?: string | null;
  attemptId?: string | null;
  payload?: Record<string, unknown>;
};

export async function appendEventTx(tx: Tx, event: NewEvent): Promise<number> {
  const [row] = await tx
    .update(runs)
    .set({ eventSeq: sql`${runs.eventSeq} + 1` })
    .where(eq(runs.id, event.runId))
    .returning({ seq: runs.eventSeq });
  if (!row) throw new Error(`run ${event.runId} not found`);
  await tx.insert(events).values({
    runId: event.runId,
    seq: row.seq,
    type: event.type,
    taskId: event.taskId ?? null,
    attemptId: event.attemptId ?? null,
    payload: event.payload ?? {},
  });
  return row.seq;
}

export function appendEvent(db: Db, event: NewEvent): Promise<number> {
  return db.transaction(async (tx) => {
    await lockRun(tx, event.runId);
    return appendEventTx(tx, event);
  });
}
