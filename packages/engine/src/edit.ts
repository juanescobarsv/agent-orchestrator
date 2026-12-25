import { handoffSchemaFor, type Finding, type Role } from "@orchestrator/shared";
import { and, eq, sql } from "drizzle-orm";
import { loadEngineConfig, type EngineConfig } from "./config";
import { lockRun, type Db } from "./db/client";
import { checkpoints, tasks } from "./db/schema";
import { RunRejection } from "./errors";
import { appendEventTx } from "./events";
import { hashJson } from "./hash";

export type EditInput = {
  runId: string;
  taskKey: string;
  /** The checkpoint version the editor started from. */
  baseVersion: number;
  payload: unknown;
  author?: string;
  /** Refuse the edit when the run already holds this many human edits. */
  maxHumanEdits?: number;
};
export type EditResult = { checkpointId: string; version: number; invalidated: string[] };

const EDITABLE_ROLES: readonly string[] = ["researcher", "analyst"];

function markOwnerClaims(
  next: Finding,
  previous: Finding,
): { payload: Finding; changed: string[] } {
  const before = new Map(previous.claims.map((c) => [c.id, c]));
  const changed: string[] = [];
  const claims = next.claims.map((claim) => {
    const old = before.get(claim.id);
    if (
      old !== undefined &&
      old.text === claim.text &&
      hashJson(old.citations) === hashJson(claim.citations)
    ) {
      return { ...claim, provenance: old.provenance };
    }
    changed.push(claim.id);
    return { ...claim, provenance: "owner" as const };
  });
  return { payload: { ...next, claims }, changed };
}

export function editCheckpoint(
  db: Db,
  input: EditInput,
  config: EngineConfig = loadEngineConfig(),
): Promise<EditResult> {
  return db.transaction(async (tx) => {
    const run = await lockRun(tx, input.runId);
    if (run.status !== "paused") {
      throw new RunRejection("invalid_status", `edits need a paused run, run is ${run.status}`);
    }
    if (input.maxHumanEdits !== undefined) {
      const [edits] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(checkpoints)
        .innerJoin(tasks, eq(tasks.id, checkpoints.taskId))
        .where(and(eq(tasks.runId, input.runId), eq(checkpoints.kind, "human_edit")));
      if ((edits?.n ?? 0) >= input.maxHumanEdits) {
        throw new RunRejection("edit_limit", `the run allows ${input.maxHumanEdits} human edit(s)`);
      }
    }
    const [task] = await tx
      .select()
      .from(tasks)
      .where(and(eq(tasks.runId, input.runId), eq(tasks.key, input.taskKey)))
      .for("update");
    if (!task) throw new RunRejection("not_found", `task ${input.taskKey} not found`);
    if (
      task.status !== "succeeded" ||
      !task.currentCheckpointId ||
      !EDITABLE_ROLES.includes(task.role)
    ) {
      throw new RunRejection("invalid_task", `task ${task.key} has no editable checkpoint`);
    }
    const parsed = handoffSchemaFor(task.role as Role).safeParse(input.payload);
    if (!parsed.success) {
      throw new RunRejection(
        "invalid_payload",
        parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
      );
    }
    const [current] = await tx
      .select()
      .from(checkpoints)
      .where(eq(checkpoints.id, task.currentCheckpointId));
    if (!current) throw new Error(`checkpoint ${task.currentCheckpointId} missing`);
    if (current.version !== input.baseVersion) {
      throw new RunRejection(
        "conflict",
        `the edit started from version ${input.baseVersion}, the current one is ${current.version}`,
      );
    }
    const [latest] = await tx
      .select({ version: sql<number>`max(${checkpoints.version})::int` })
      .from(checkpoints)
      .where(eq(checkpoints.taskId, task.id));
    const version = (latest?.version ?? current.version) + 1;

    let payload: unknown = parsed.data;
    let changed: string[] = [];
    if (task.role === "researcher") {
      const marked = markOwnerClaims(parsed.data as Finding, current.payload as Finding);
      payload = marked.payload;
      changed = marked.changed;
    }
    const [created] = await tx
      .insert(checkpoints)
      .values({
        taskId: task.id,
        version,
        kind: "human_edit",
        attemptId: null,
        author: input.author ?? "owner",
        payload,
        payloadHash: hashJson(payload),
        inputHash: current.inputHash,
        supersedesId: current.id,
      })
      .returning({ id: checkpoints.id });
    if (!created) throw new Error("checkpoint insert returned no row");
    await tx.update(tasks).set({ currentCheckpointId: created.id }).where(eq(tasks.id, task.id));
    await appendEventTx(tx, {
      runId: input.runId,
      type: "finding.edited",
      taskId: task.id,
      payload: { key: task.key, version, changedClaims: changed },
    });

    const downstream = sql`(
        with recursive downstream(id) as (
          select task_id from task_deps where depends_on_task_id = ${task.id}
          union
          select d.task_id from task_deps d join downstream s on d.depends_on_task_id = s.id
        ) select id from downstream)`;
    // New inputs get a fresh allowance. attempt_no only grows, because attempts are kept.
    const allowance = sql`max_attempts = attempt_no + ${config.maxAttempts}::int`;
    // A ready dependent was promoted on the old inputs; blocked sends it back through promotion.
    await tx.execute(
      sql`update tasks set status = 'blocked', ${allowance} where status = 'ready' and id in ${downstream}`,
    );
    const { rows } = await tx.execute<{ id: string; key: string }>(sql`
      update tasks set status = 'stale', ${allowance}
      where status = 'succeeded' and id in ${downstream}
      returning id, key`);
    rows.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    for (const row of rows) {
      await appendEventTx(tx, {
        runId: input.runId,
        type: "task.invalidated",
        taskId: row.id,
        payload: { key: row.key, cause: task.key },
      });
    }
    return { checkpointId: created.id, version, invalidated: rows.map((r) => r.key) };
  });
}
