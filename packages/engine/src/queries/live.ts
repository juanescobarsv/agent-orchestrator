import { EVENT_TYPES } from "@orchestrator/shared";
import { and, asc, eq, gt } from "drizzle-orm";
import { z } from "zod";
import type { Db, Tx } from "../db/client";
import { events, runs, tasks } from "../db/schema";
import { getRunSnapshot, runSnapshotSchema } from "./run-detail";

export const LIVE_EVENT_LIMIT = 500;

export const liveEventSchema = z.object({
  seq: z.number().int().positive(),
  type: z.enum(EVENT_TYPES),
  taskKey: z.string().nullable(),
  at: z.coerce.date().transform((d) => d.toISOString()),
});

export const liveRunSchema = z.object({
  events: z.array(liveEventSchema),
  snapshot: runSnapshotSchema.nullable(),
});

export type LiveEvent = z.infer<typeof liveEventSchema>;
export type LiveRun = z.infer<typeof liveRunSchema>;

/** One database snapshot for both reads, so a terminal status never arrives before its events. */
export function getLiveRun(db: Db, runId: string, after: number): Promise<LiveRun | null> {
  return db.transaction((tx) => readLiveRun(tx, runId, after), {
    isolationLevel: "repeatable read",
    accessMode: "read only",
  });
}

async function readLiveRun(db: Db | Tx, runId: string, after: number): Promise<LiveRun | null> {
  const rows = await db
    .select({ seq: events.seq, type: events.type, taskKey: tasks.key, at: events.at })
    .from(events)
    .leftJoin(tasks, eq(tasks.id, events.taskId))
    .where(and(eq(events.runId, runId), gt(events.seq, after)))
    .orderBy(asc(events.seq))
    .limit(LIVE_EVENT_LIMIT);
  if (rows.length === 0) {
    const [run] = await db.select({ id: runs.id }).from(runs).where(eq(runs.id, runId));
    return run ? { events: [], snapshot: null } : null;
  }
  const snapshot = await getRunSnapshot(db, runId);
  if (!snapshot) return null;
  return liveRunSchema.parse({ events: rows, snapshot });
}
