import { parseEnv, type Role, type Usage } from "@orchestrator/shared";
import { eq } from "drizzle-orm";
import { commitSuccess } from "../commit";
import { engineConfigFrom } from "../config";
import type { Db } from "../db/client";
import { taskDeps, tasks } from "../db/schema";
import { taskInputHash } from "../input-hash";
import { claim } from "../queue";
import { insertRun, insertTask } from "./factories";

export type DagSpec = { key: string; role: Role; dependsOn: readonly string[] };

export const PROMPT_VERSION = (): string => "prompt-v1";

const usage: Usage = { inputTokens: 10, outputTokens: 10, cachedTokens: 0, costUsd: 0, model: "m" };
const citation = { documentId: "d", passageId: "p", quote: "q" };

export function payloadFor(role: Role, key: string): unknown {
  switch (role) {
    case "researcher":
      return {
        claims: [
          { id: `${key}-c1`, text: `claim of ${key}`, citations: [citation], provenance: "agent" },
        ],
        dropped: [],
      };
    case "critic":
      return { verdicts: [{ claimId: `${key}-c1`, verdict: "supported", rationale: "ok" }] };
    case "analyst":
      return {
        kind: "k",
        rows: [{ text: `row of ${key}`, cites: [{ taskKey: key, claimId: "c" }] }],
      };
    default:
      return { title: key, summary: "s", sections: [], openQuestions: [] };
  }
}

export async function materializeDag(db: Db, dag: readonly DagSpec[]) {
  const run = await insertRun(db, { status: "running" });
  const byKey = new Map<string, typeof tasks.$inferSelect>();
  for (const node of dag) {
    byKey.set(
      node.key,
      await insertTask(db, run.id, {
        key: node.key,
        role: node.role,
        status: node.dependsOn.length === 0 ? "ready" : "blocked",
      }),
    );
  }
  const idOf = (key: string): string => {
    const row = byKey.get(key);
    if (!row) throw new Error(`unknown task ${key}`);
    return row.id;
  };
  for (const node of dag) {
    for (const dep of node.dependsOn) {
      await db
        .insert(taskDeps)
        .values({ runId: run.id, taskId: idOf(node.key), dependsOnTaskId: idOf(dep) });
    }
  }
  return { run, idOf };
}

export const scenarioConfig = engineConfigFrom(parseEnv({}), { leaseMs: 60_000, backoffJitter: 0 });

export async function drain(db: Db, workerId = "w1"): Promise<string[]> {
  const attempted: string[] = [];
  for (;;) {
    const claimed = await claim(db, workerId, 3, scenarioConfig);
    if (claimed.length === 0) return attempted;
    for (const c of claimed) {
      attempted.push(c.key);
      const inputHash = await taskInputHash(db, c.taskId, PROMPT_VERSION);
      await commitSuccess(
        db,
        { taskId: c.taskId, runId: c.runId, workerId, attemptNo: c.attemptNo },
        { payload: payloadFor(c.role as Role, c.key), usage, inputHash },
      );
    }
  }
}

export const taskRows = (db: Db, runId: string) =>
  db.select().from(tasks).where(eq(tasks.runId, runId));
