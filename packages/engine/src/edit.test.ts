import { transitiveDependents, type Finding, type Role } from "@orchestrator/shared";
import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { commitFailure } from "./commit";
import { editCheckpoint } from "./edit";
import { checkpoints, events, runs, tasks } from "./db/schema";
import { auditInputHashes } from "./input-hash";
import { RunRejection } from "./errors";
import { pauseRun, resumeRun } from "./pause";
import { claim } from "./queue";
import referenceDags from "./testing/reference-dags.json";
import {
  drain,
  materializeDag,
  payloadFor,
  PROMPT_VERSION,
  scenarioConfig,
  taskRows,
  type DagSpec,
} from "./testing/dag-scenario";
import { createTestDatabase, type TestDatabase } from "./testing/db-harness";
import { insertTask } from "./testing/factories";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);

const diamond: DagSpec[] = [
  { key: "r1", role: "researcher", dependsOn: [] },
  { key: "r2", role: "researcher", dependsOn: [] },
  { key: "an", role: "analyst", dependsOn: ["r1"] },
  { key: "an2", role: "analyst", dependsOn: ["an", "r2"] },
  { key: "cr", role: "critic", dependsOn: ["r2"] },
];

function editedPayload(role: Role, key: string): unknown {
  const base = payloadFor(role, key) as Record<string, unknown>;
  if (role === "researcher") {
    const finding = base as Finding;
    return {
      ...finding,
      claims: [
        { ...finding.claims[0], text: "edited text" },
        {
          id: `${key}-new`,
          text: "added",
          citations: [{ documentId: "d", passageId: "p", quote: "q" }],
          provenance: "agent",
        },
      ],
    };
  }
  return { ...base, kind: "edited-kind" };
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomDag(seed: number): DagSpec[] {
  const rnd = mulberry32(seed);
  const n = 6 + Math.floor(rnd() * 5);
  return Array.from({ length: n }, (_, i) => {
    const dependsOn = Array.from({ length: i }, (_, j) => j)
      .filter(() => rnd() < 0.35)
      .map((j) => `n${j}`);
    return { key: `n${i}`, role: dependsOn.length ? "analyst" : "researcher", dependsOn };
  });
}

function editTarget(dag: readonly DagSpec[]): string | null {
  for (const node of dag) {
    if (node.role !== "researcher" && node.role !== "analyst") continue;
    const dependents = transitiveDependents(dag, node.key);
    if (dependents.length > 0 && dag.length - 1 - dependents.length > 0) return node.key;
  }
  return null;
}

describe.skipIf(!hasDb)("editCheckpoint", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase({ max: 10 });
  });
  beforeEach(async () => {
    await t.db.delete(runs);
  });
  afterAll(async () => {
    await t?.close();
  });

  async function pausedWithGate(dag: readonly DagSpec[]) {
    const scenario = await materializeDag(t.db, dag);
    await insertTask(t.db, scenario.run.id, {
      key: "gate",
      status: "ready",
      runAfter: new Date(Date.now() + 86_400_000),
    });
    await drain(t.db);
    await pauseRun(t.db, scenario.run.id);
    return scenario;
  }
  const edit = (runId: string, taskKey: string, payload: unknown, baseVersion = 1) =>
    editCheckpoint(t.db, { runId, taskKey, payload, baseVersion });
  const code = async (p: Promise<unknown>) =>
    ((await p.catch((e: unknown) => e)) as RunRejection).code;

  it("inserts a human_edit checkpoint, owner-marks changed claims, invalidates dependents", async () => {
    const { run, idOf } = await pausedWithGate(diamond);
    const before = await t.db
      .select()
      .from(checkpoints)
      .where(eq(checkpoints.taskId, idOf("r1")));
    const result = await edit(run.id, "r1", editedPayload("researcher", "r1"));
    expect(result.invalidated).toEqual(["an", "an2"]);

    const after = await t.db
      .select()
      .from(checkpoints)
      .where(eq(checkpoints.taskId, idOf("r1")))
      .orderBy(asc(checkpoints.version));
    expect(after).toHaveLength(2);
    expect(after[0]).toEqual(before[0]);
    const human = after[1];
    expect(human).toMatchObject({
      version: 2,
      kind: "human_edit",
      attemptId: null,
      author: "owner",
      supersedesId: before[0]?.id,
    });
    const claims = (human?.payload as Finding).claims;
    expect(claims.map((c) => [c.id, c.provenance])).toEqual([
      ["r1-c1", "owner"],
      ["r1-new", "owner"],
    ]);

    const rows = new Map((await taskRows(t.db, run.id)).map((r) => [r.key, r]));
    expect(rows.get("r1")?.status).toBe("succeeded");
    expect(rows.get("r1")?.currentCheckpointId).toBe(human?.id);
    expect([...rows].filter(([, r]) => r.status === "stale").map(([k]) => k)).toEqual(
      expect.arrayContaining(["an", "an2"]),
    );
    expect(rows.get("r2")?.status).toBe("succeeded");
    expect(rows.get("cr")?.status).toBe("succeeded");

    const log = await t.db.select().from(events).where(eq(events.runId, run.id));
    expect(log.filter((e) => e.type === "finding.edited")).toHaveLength(1);
    expect(
      log
        .filter((e) => e.type === "task.invalidated")
        .map((e) => (e.payload as { key: string }).key)
        .sort(),
    ).toEqual(["an", "an2"]);
  });

  it("returns a ready dependent to blocked so it cannot be claimed on stale inputs", async () => {
    const { run, idOf } = await pausedWithGate([
      ...diamond,
      { key: "fin", role: "synthesizer", dependsOn: ["an", "cr"] },
    ]);
    await t.pool.query(
      "update tasks set status = 'ready', current_checkpoint_id = null where id = $1",
      [idOf("fin")],
    );
    await edit(run.id, "r1", editedPayload("researcher", "r1"));
    const rows = new Map((await taskRows(t.db, run.id)).map((r) => [r.key, r.status]));
    expect(rows.get("an")).toBe("stale");
    expect(rows.get("fin")).toBe("blocked");
    expect(rows.get("cr")).toBe("succeeded");
  });

  it("keeps the previous provenance of a claim that did not change", async () => {
    const { run, idOf } = await pausedWithGate(diamond);
    const unchanged = payloadFor("researcher", "r1");
    await edit(run.id, "r1", unchanged);
    const latest = await t.db
      .select()
      .from(checkpoints)
      .where(eq(checkpoints.taskId, idOf("r1")))
      .orderBy(asc(checkpoints.version));
    expect((latest[1]?.payload as Finding).claims[0]?.provenance).toBe("agent");
  });

  it("refuses an edit that started from an older version and keeps the first edit", async () => {
    const { run, idOf } = await pausedWithGate(diamond);
    const original = payloadFor("researcher", "r1") as Finding;
    const [first] = original.claims;
    if (!first) throw new Error("the fixture has no claim");
    const fixed = { ...first, text: "fixed by A" };
    const added = { ...first, id: "r1-new", text: "added by B" };
    const latest = async () => {
      const rows = await t.db
        .select()
        .from(checkpoints)
        .where(eq(checkpoints.taskId, idOf("r1")))
        .orderBy(asc(checkpoints.version));
      const { claims } = rows.at(-1)?.payload as Finding;
      return { versions: rows.length, claims: claims.map((c) => [c.text, c.provenance]) };
    };

    await edit(run.id, "r1", { ...original, claims: [fixed] }, 1);
    const afterA = { versions: 2, claims: [["fixed by A", "owner"]] };
    expect(await latest()).toEqual(afterA);

    // B still has version 1 open, where the first claim has the agent's text.
    expect(await code(edit(run.id, "r1", { ...original, claims: [first, added] }, 1))).toBe(
      "conflict",
    );
    expect(await latest()).toEqual(afterA);

    await edit(run.id, "r1", { ...original, claims: [fixed, added] }, 2);
    expect(await latest()).toEqual({
      versions: 3,
      claims: [
        ["fixed by A", "owner"],
        ["added by B", "owner"],
      ],
    });
  });

  it("rejects an edit unless the run is paused, the task succeeded and the role editable", async () => {
    const { run } = await pausedWithGate(diamond);
    await resumeRun(t.db, run.id);
    expect(await code(edit(run.id, "r1", payloadFor("researcher", "r1")))).toBe("invalid_status");
    await pauseRun(t.db, run.id);
    expect(await code(edit(run.id, "gate", payloadFor("researcher", "gate")))).toBe("invalid_task");
    expect(await code(edit(run.id, "cr", payloadFor("critic", "cr")))).toBe("invalid_task");
    expect(await code(edit(run.id, "missing", {}))).toBe("not_found");
    const count = (await t.db.select().from(checkpoints)).length;
    expect(count).toBe(diamond.length);
  });

  it("rejects a payload that fails the role schema and changes nothing", async () => {
    const { run } = await pausedWithGate(diamond);
    expect(await code(edit(run.id, "r1", { claims: "nope" }))).toBe("invalid_payload");
    expect(await code(edit(run.id, "an", payloadFor("researcher", "an")))).toBe("invalid_payload");
    expect((await t.db.select().from(checkpoints)).length).toBe(diamond.length);
    const stale = (await taskRows(t.db, run.id)).filter((r) => r.status === "stale");
    expect(stale).toHaveLength(0);
  });

  const reference = Object.entries(referenceDags).map(
    ([name, dag]) => [name, dag as DagSpec[]] as const,
  );
  const random = Array.from({ length: 200 }, (_, i) => randomDag(i + 1))
    .filter((dag) => editTarget(dag) !== null)
    .slice(0, 20)
    .map((dag, i) => [`random-${i}`, dag] as const);

  it("generates 20 usable random DAGs", () => {
    expect(random).toHaveLength(20);
    expect(reference.every(([, dag]) => editTarget(dag) !== null)).toBe(true);
  });

  it.each([...reference, ...random])(
    "re-runs exactly the dependents after edit and resume: %s",
    async (_name, dag) => {
      const target = editTarget(dag);
      if (!target) throw new Error("no edit target");
      const role = dag.find((n) => n.key === target)?.role as Role;
      const { run } = await pausedWithGate(dag);
      const expected = transitiveDependents(dag, target).sort();
      expect(expected.length).toBeGreaterThan(0);
      expect(dag.length - 1 - expected.length).toBeGreaterThan(0);

      await edit(run.id, target, editedPayload(role, target));
      expect(await resumeRun(t.db, run.id)).toEqual({ resumed: true });
      const attempted = await drain(t.db);

      expect([...attempted].sort()).toEqual(expected);
      const rows = await taskRows(t.db, run.id);
      expect(rows.filter((r) => r.key !== "gate").every((r) => r.status === "succeeded")).toBe(
        true,
      );
      expect(await auditInputHashes(t.db, run.id, PROMPT_VERSION)).toEqual([]);
    },
    60_000,
  );

  it("the input hash audit fails on a doctored task spec", async () => {
    const { run, idOf } = await pausedWithGate(diamond);
    expect(await auditInputHashes(t.db, run.id, PROMPT_VERSION)).toEqual([]);
    await t.db
      .update(tasks)
      .set({ spec: { doctored: true } })
      .where(eq(tasks.id, idOf("r2")));
    const bad = await auditInputHashes(t.db, run.id, PROMPT_VERSION);
    expect(bad.map((m) => m.taskKey)).toContain("r2");
  });

  it("the input hash audit sees a dependency whose checkpoint changed under a succeeded task", async () => {
    const { run, idOf } = await pausedWithGate(diamond);
    await t.db.execute(sql`update tasks set status = 'succeeded' where id = ${idOf("an")}`);
    await edit(run.id, "r1", editedPayload("researcher", "r1"));
    await t.db.execute(sql`update tasks set status = 'succeeded' where id = ${idOf("an")}`);
    const bad = await auditInputHashes(t.db, run.id, PROMPT_VERSION);
    expect(bad.map((m) => m.taskKey)).toContain("an");
  });
  it("an edit on one run edits only the addressed run", async () => {
    const a = await pausedWithGate(diamond);
    const b = await pausedWithGate(diamond);
    const result = await edit(b.run.id, "r1", editedPayload("researcher", "r1"));
    expect(result.version).toBe(2);

    const versions = async (taskId: string) =>
      (
        await t.db
          .select({ version: checkpoints.version })
          .from(checkpoints)
          .where(eq(checkpoints.taskId, taskId))
      ).map((c) => c.version);
    expect(await versions(a.idOf("r1"))).toEqual([1]);
    expect(await versions(b.idOf("r1"))).toHaveLength(2);
    const rowsA = await taskRows(t.db, a.run.id);
    expect(rowsA.filter((r) => r.key !== "gate").map((r) => r.status)).toEqual(
      Array(diamond.length).fill("succeeded"),
    );
    const eventsA = await t.db.select().from(events).where(eq(events.runId, a.run.id));
    expect(eventsA.map((e) => e.type)).not.toContain("finding.edited");
  });

  /** `an` used every attempt it had, then its researcher is edited and the run resumed. */
  async function rerunAfterLastAttempt() {
    const { run, idOf } = await pausedWithGate(diamond);
    const id = idOf("an");
    await t.db.update(tasks).set({ attemptNo: 3, maxAttempts: 3 }).where(eq(tasks.id, id));
    await edit(run.id, "r1", editedPayload("researcher", "r1"));
    await resumeRun(t.db, run.id);
    const [rerun] = await claim(t.db, "w1", 1, scenarioConfig);
    expect(rerun).toMatchObject({ key: "an", attemptNo: 4 });
    const lease = { taskId: id, runId: run.id, workerId: "w1", attemptNo: 4 };
    const status = async () =>
      (await taskRows(t.db, run.id)).find((r) => r.key === "an")?.status ?? null;
    return { run, id, lease, status };
  }

  it("gives an invalidated task a fresh allowance: a failed rerun is retried", async () => {
    const { lease, status } = await rerunAfterLastAttempt();
    expect(await commitFailure(t.db, lease, { errorCode: "timeout" }, scenarioConfig)).toBe(
      "retry",
    );
    expect(await status()).toBe("ready");
  });

  it("gives an invalidated task a fresh allowance: a killed rerun is retried", async () => {
    const { run, id, status } = await rerunAfterLastAttempt();
    await t.db
      .update(tasks)
      .set({ leaseExpiresAt: sql`now() - interval '1 second'` })
      .where(eq(tasks.id, id));
    await claim(t.db, "w2", 1, scenarioConfig);
    expect(await status()).toBe("ready");
    const log = await t.db.select().from(events).where(eq(events.runId, run.id));
    expect(log.find((e) => e.type === "lease.expired")?.payload).toMatchObject({
      outcome: "retry",
    });
  });

  it("still fails an invalidated task once its fresh allowance is used", async () => {
    const { run, id, status } = await rerunAfterLastAttempt();
    const { maxAttempts } = scenarioConfig;
    const outcomes: string[] = [];
    for (let attemptNo = 4; attemptNo < 4 + maxAttempts; attemptNo++) {
      const lease = { taskId: id, runId: run.id, workerId: "w1", attemptNo };
      outcomes.push(await commitFailure(t.db, lease, { errorCode: "timeout" }, scenarioConfig));
      await t.db
        .update(tasks)
        .set({ runAfter: sql`now()` })
        .where(eq(tasks.id, id));
      await claim(t.db, "w1", 1, scenarioConfig);
    }
    expect(outcomes).toEqual([...Array(maxAttempts - 1).fill("retry"), "failed"]);
    expect(await status()).toBe("failed");
  });

  it("lets only one of two concurrent edits through when the run allows one", async () => {
    const { run } = await pausedWithGate(diamond);
    const one = (key: string) =>
      editCheckpoint(t.db, {
        runId: run.id,
        taskKey: key,
        baseVersion: 1,
        payload: editedPayload("researcher", key),
        maxHumanEdits: 1,
      });
    const results = await Promise.allSettled([one("r1"), one("r2")]);
    const refused = results.flatMap((r) => (r.status === "rejected" ? [r.reason] : []));
    expect(refused.map((e: RunRejection) => e.code)).toEqual(["edit_limit"]);
    const rows = await t.db.select().from(checkpoints).where(eq(checkpoints.kind, "human_edit"));
    expect(rows).toHaveLength(1);
  });

  it("rejects an unknown run with not_found", async () => {
    const unknown = "00000000-0000-4000-8000-000000000000";
    expect(await code(edit(unknown, "r1", {}))).toBe("not_found");
    expect(await code(pauseRun(t.db, unknown))).toBe("not_found");
  });

  it("the input hash audit only reads the requested run", async () => {
    const a = await pausedWithGate(diamond);
    const b = await pausedWithGate(diamond);
    await t.db
      .update(tasks)
      .set({ spec: { doctored: true } })
      .where(eq(tasks.id, b.idOf("r2")));
    expect(await auditInputHashes(t.db, a.run.id, PROMPT_VERSION)).toEqual([]);
    const bad = await auditInputHashes(t.db, b.run.id, PROMPT_VERSION);
    expect(bad.map((m) => m.taskKey)).toContain("r2");
  });

  it("invalidation skips downstream tasks that are not succeeded", async () => {
    const { run, idOf } = await pausedWithGate(diamond);
    await t.db.execute(sql`update tasks set status = 'blocked' where id = ${idOf("an2")}`);
    const result = await edit(run.id, "r1", editedPayload("researcher", "r1"));
    expect(result.invalidated).toEqual(["an"]);
    const rows = new Map((await taskRows(t.db, run.id)).map((r) => [r.key, r.status]));
    expect(rows.get("an")).toBe("stale");
    expect(rows.get("an2")).toBe("blocked");
  });
});
