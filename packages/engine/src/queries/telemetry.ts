import { ATTEMPT_STATUSES, ERROR_CODES, ROLES } from "@orchestrator/shared";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { attempts, events, runs, taskDeps, tasks } from "../db/schema";

const attemptRowSchema = z.object({
  attemptId: z.string(),
  taskKey: z.string(),
  role: z.enum(ROLES),
  attemptNo: z.number().int(),
  status: z.enum(ATTEMPT_STATUSES),
  errorCode: z.enum(ERROR_CODES).nullable(),
  injectedFault: z.boolean(),
  startOffsetMs: z.number(),
  durationMs: z.number().nullable(),
  inputTokens: z.number().int().nullable(),
  outputTokens: z.number().int().nullable(),
  cachedTokens: z.number().int().nullable(),
  costUsd: z.string().nullable(),
});

const totalsSchema = z.object({
  attempts: z.number().int(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  cachedTokens: z.number().int(),
  costUsd: z.string(),
});

const telemetrySchema = z.object({
  runId: z.string(),
  attempts: z.array(attemptRowSchema),
  perAgent: z.array(totalsSchema.extend({ role: z.enum(ROLES) })),
  totals: totalsSchema,
  wallMs: z.number(),
  sequentialMs: z.number(),
  ratio: z.number().nullable(),
  criticalPathMs: z.number(),
});

export type AttemptTelemetry = z.infer<typeof attemptRowSchema>;
export type TelemetryTotals = z.infer<typeof totalsSchema>;
export type Telemetry = z.infer<typeof telemetrySchema>;

const MICROS = 1_000_000n;

function toMicros(usd: string): bigint {
  const [whole = "0", frac = ""] = usd.split(".");
  return BigInt(whole) * MICROS + BigInt(frac.padEnd(6, "0").slice(0, 6));
}

function fromMicros(micros: bigint): string {
  return `${micros / MICROS}.${String(micros % MICROS).padStart(6, "0")}`;
}

function sumTotals(rows: readonly AttemptTelemetry[]): TelemetryTotals {
  let micros = 0n;
  const totals = { attempts: rows.length, inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
  for (const r of rows) {
    totals.inputTokens += r.inputTokens ?? 0;
    totals.outputTokens += r.outputTokens ?? 0;
    totals.cachedTokens += r.cachedTokens ?? 0;
    if (r.costUsd !== null) micros += toMicros(r.costUsd);
  }
  return { ...totals, costUsd: fromMicros(micros) };
}

function longestPath(
  weights: ReadonlyMap<string, number>,
  deps: ReadonlyMap<string, readonly string[]>,
): number {
  const memo = new Map<string, number>();
  const visit = (id: string): number => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    memo.set(id, 0);
    let best = 0;
    for (const dep of deps.get(id) ?? []) best = Math.max(best, visit(dep));
    const total = best + (weights.get(id) ?? 0);
    memo.set(id, total);
    return total;
  };
  let longest = 0;
  for (const id of weights.keys()) longest = Math.max(longest, visit(id));
  return longest;
}

export async function getTelemetry(
  db: Db,
  runId: string,
  now: Date = new Date(),
): Promise<Telemetry | null> {
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  if (!run) return null;

  const taskRows = await db
    .select({ id: tasks.id, key: tasks.key, role: tasks.role })
    .from(tasks)
    .where(eq(tasks.runId, runId));
  const taskById = new Map(taskRows.map((t) => [t.id, t]));
  const attemptRows = await db
    .select()
    .from(attempts)
    .where(eq(attempts.runId, runId))
    .orderBy(asc(attempts.startedAt), asc(attempts.attemptNo));
  const depRows = await db.select().from(taskDeps).where(eq(taskDeps.runId, runId));
  const eventRows = await db
    .select({
      type: events.type,
      attemptId: events.attemptId,
      payload: events.payload,
      at: events.at,
    })
    .from(events)
    .where(
      and(
        eq(events.runId, runId),
        inArray(events.type, ["attempt.failed", "run.paused", "run.resumed"]),
      ),
    )
    .orderBy(asc(events.seq));

  const injected = new Set(
    eventRows
      .filter(
        (e) =>
          e.type === "attempt.failed" && (e.payload as { injected?: unknown }).injected === true,
      )
      .map((e) => e.attemptId),
  );

  const rows = attemptRows.map((a) => {
    const task = taskById.get(a.taskId);
    return attemptRowSchema.parse({
      attemptId: a.id,
      taskKey: task?.key,
      role: task?.role,
      attemptNo: a.attemptNo,
      status: a.status,
      errorCode: a.errorCode,
      injectedFault: injected.has(a.id),
      startOffsetMs: a.startedAt.getTime() - run.startedAt.getTime(),
      durationMs: a.endedAt ? a.endedAt.getTime() - a.startedAt.getTime() : null,
      inputTokens: a.inputTokens,
      outputTokens: a.outputTokens,
      cachedTokens: a.cachedTokens,
      costUsd: a.estCostUsd,
    });
  });

  const end = (run.endedAt ?? now).getTime();
  let pausedMs = 0;
  let pausedSince: number | null = null;
  for (const e of eventRows) {
    if (e.type === "run.paused" && pausedSince === null) pausedSince = e.at.getTime();
    if (e.type === "run.resumed" && pausedSince !== null) {
      pausedMs += e.at.getTime() - pausedSince;
      pausedSince = null;
    }
  }
  if (pausedSince !== null) pausedMs += Math.max(0, end - pausedSince);
  const wallMs = Math.max(0, end - run.startedAt.getTime() - pausedMs);

  const sequentialMs = rows
    .filter((r) => r.status === "succeeded")
    .reduce((sum, r) => sum + (r.durationMs ?? 0), 0);

  const weights = new Map<string, number>(taskRows.map((t) => [t.id, 0]));
  for (const a of attemptRows) {
    if (a.status === "succeeded" && a.endedAt) {
      weights.set(a.taskId, a.endedAt.getTime() - a.startedAt.getTime());
    }
  }
  const deps = new Map<string, string[]>();
  for (const d of depRows) deps.set(d.taskId, [...(deps.get(d.taskId) ?? []), d.dependsOnTaskId]);

  const perAgent = ROLES.flatMap((role) => {
    const own = rows.filter((r) => r.role === role);
    return own.length ? [{ role, ...sumTotals(own) }] : [];
  });

  return telemetrySchema.parse({
    runId,
    attempts: rows,
    perAgent,
    totals: sumTotals(rows),
    wallMs,
    sequentialMs,
    ratio: wallMs > 0 ? sequentialMs / wallMs : null,
    criticalPathMs: longestPath(weights, deps),
  });
}
