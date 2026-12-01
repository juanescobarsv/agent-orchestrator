import { checkpoints, createRun, seedCorpus, taskDeps, tasks } from "@orchestrator/engine";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test, withStack } from "./harness";
import { randomUUID } from "node:crypto";

const stack = withStack({ worker: false });

const cite = { documentId: "doc-1", passageId: "p-1", quote: "Revenue grew 12 percent" };
const finding = {
  claims: [
    { id: "c1", text: "Original claim text", citations: [cite], provenance: "agent" },
    { id: "c2", text: "Untouched claim", citations: [cite], provenance: "agent" },
  ],
  dropped: [],
};

async function seedPausedRun(provider: "replay" | "claude-cli") {
  const corpusVersion = `e2e-${randomUUID()}`;
  await seedCorpus(stack.handle.db, {
    template: `e2e-edit-${corpusVersion}`,
    corpusVersion,
    documents: [
      {
        id: "doc-1",
        title: "Quarterly update",
        kind: "report",
        tags: [],
        passages: [{ id: "p-1", body: "Intro. Revenue grew 12 percent in Q3. Outro." }],
      },
    ],
  });
  const { runId, planTaskId } = await createRun(stack.handle.db, {
    template: "market-analysis",
    corpusVersion,
    provider,
  });
  const ids = new Map<string, string>([["plan", planTaskId]]);
  const add = async (key: string, role: "researcher" | "critic", payload: unknown, dep: string) => {
    const [task] = await stack.handle.db
      .insert(tasks)
      .values({
        runId,
        key,
        role,
        spec: {},
        status: "succeeded",
        maxAttempts: 3,
        tokenBudget: 1000,
      })
      .returning({ id: tasks.id });
    const id = task?.id as string;
    ids.set(key, id);
    await stack.handle.db
      .insert(taskDeps)
      .values({ runId, taskId: id, dependsOnTaskId: ids.get(dep) as string });
    const [cp] = await stack.handle.db
      .insert(checkpoints)
      .values({
        taskId: id,
        version: 1,
        kind: "agent_output",
        author: role,
        payload,
        payloadHash: randomUUID(),
      })
      .returning({ id: checkpoints.id });
    await stack.handle.pool.query("update tasks set current_checkpoint_id = $1 where id = $2", [
      cp?.id,
      id,
    ]);
  };
  await add("research-1", "researcher", finding, "plan");
  await add(
    "critic-1",
    "critic",
    { verdicts: [{ claimId: "c1", verdict: "supported", rationale: "ok" }] },
    "research-1",
  );
  await stack.handle.pool.query("update runs set status = 'paused' where id = $1", [runId]);
  return runId;
}

const editCount = async (runId: string) =>
  Number(
    (
      await stack.handle.pool.query(
        "select count(*) from checkpoints c join tasks t on t.id = c.task_id where t.run_id = $1 and c.kind = 'human_edit'",
        [runId],
      )
    ).rows[0].count,
  );

async function serious(page: Page) {
  return (await new AxeBuilder({ page }).analyze()).violations.filter((v) =>
    ["serious", "critical"].includes(v.impact ?? ""),
  );
}

async function shoot(page: Page, name: string) {
  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    await page.screenshot({ path: `../../docs/screenshots/${name}-${theme}.png`, fullPage: true });
  }
}

test("a JSON edit on a paused run shows the diff and marks dependents stale", async ({ page }) => {
  const runId = await seedPausedRun("claude-cli");
  await page.goto(`/runs/${runId}/tasks/research-1`);
  await page.getByRole("button", { name: "Edit checkpoint" }).click();
  const box = page.getByLabel("Payload (JSON)");
  const bad = { ...finding, claims: [{ id: "c1" }] };
  await box.fill(JSON.stringify(bad));
  await expect(page.getByRole("list", { name: "Validation issues" })).toContainText(
    "claims.0.text",
  );
  await expect(page.getByRole("button", { name: "Save edit" })).toBeDisabled();
  const edited = {
    ...finding,
    claims: [{ ...finding.claims[0], text: "Edited claim text" }, finding.claims[1]],
  };
  await box.fill(JSON.stringify(edited));
  await expect(page.getByRole("button", { name: "Save edit" })).toBeEnabled();
  await page.getByRole("button", { name: "Save edit" }).click();
  await expect(page.getByRole("status")).toContainText("Saved v2. Stale: critic-1");
  const diff = page.getByRole("region", { name: "Edit v2" });
  await expect(diff).toContainText("claims.0.text");
  await expect(diff).toContainText("Original claim text");
  await expect(diff).toContainText("Edited claim text");
  await expect(diff).toContainText("by owner");
  await expect(diff).not.toContainText("claims.1");
  expect(await editCount(runId)).toBe(1);
  expect(await serious(page)).toEqual([]);
  await shoot(page, "edit");
  await page.goto(`/runs/${runId}`);
  await expect(page.getByText("stale").first()).toBeVisible();
});

test("a stale page cannot write once the run is no longer paused", async ({ page }) => {
  const runId = await seedPausedRun("claude-cli");
  await page.goto(`/runs/${runId}/tasks/research-1`);
  await page.getByRole("button", { name: "Edit checkpoint" }).click();
  await stack.handle.pool.query("update runs set status = 'running' where id = $1", [runId]);
  await page.getByRole("button", { name: "Save edit" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "paused" })).toBeVisible();
  expect(await editCount(runId)).toBe(0);
});

test("replay mode offers curated edits, disables free text and allows one edit per run", async ({
  page,
}) => {
  const runId = await seedPausedRun("replay");
  await page.goto(`/runs/${runId}/tasks/research-1`);
  await page.getByRole("button", { name: "Edit checkpoint" }).click();
  await expect(page.getByLabel("Curated edit").getByRole("option")).toHaveCount(2);
  await expect(page.getByLabel("Free text")).toBeDisabled();
  await expect(page.getByText("free-text edits need claude-cli")).toBeVisible();
  await page.getByRole("button", { name: "Save edit" }).click();
  await expect(page.getByRole("status")).toContainText("Saved v2");
  expect(await editCount(runId)).toBe(1);
  await page.reload();
  await page.getByRole("button", { name: "Edit checkpoint" }).click();
  await expect(page.getByLabel("Curated edit")).toBeDisabled();
  await expect(page.getByText("This run already used its one curated edit.")).toBeVisible();
});

test("the editor entry is disabled with a reason on a run that is not paused", async ({ page }) => {
  const runId = await seedPausedRun("claude-cli");
  await stack.handle.pool.query("update runs set status = 'running' where id = $1", [runId]);
  await page.goto(`/runs/${runId}/tasks/research-1`);
  await expect(page.getByRole("button", { name: "Edit checkpoint" })).toBeDisabled();
  await expect(page.getByText("Pause the run to edit a checkpoint.")).toBeVisible();
});
