import {
  attempts,
  checkpoints,
  createRun,
  seedCorpus,
  taskDeps,
  tasks,
} from "@orchestrator/engine";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test, withStack } from "./harness";
import { randomUUID } from "node:crypto";

const stack = withStack({ worker: false });

const QUOTE = "Revenue grew 12 percent";
const cite = { documentId: "doc-1", passageId: "p-1", quote: QUOTE };
const HOSTILE = [
  "Plain paragraph survives.",
  "<script>window.__pwned = 1</script>",
  '<img src="https://x.invalid/a.png">',
  "![tracker](https://x.invalid/t.png)",
].join("\n\n");

async function seedRun(status: "completed" | "budget_stopped") {
  const corpusVersion = `e2e-${randomUUID()}`;
  await seedCorpus(stack.handle.db, {
    template: `e2e-handoff-${corpusVersion}`,
    corpusVersion,
    documents: [
      {
        id: "doc-1",
        title: "Quarterly update",
        kind: "report",
        tags: [],
        passages: [{ id: "p-1", body: `Intro. ${QUOTE} in Q3. Outro.` }],
      },
    ],
  });
  const { runId, planTaskId } = await createRun(stack.handle.db, {
    template: "market-analysis",
    corpusVersion,
    provider: "replay",
  });
  const ids = new Map<string, string>([["plan", planTaskId]]);
  const add = async (
    key: string,
    role: "researcher" | "critic" | "synthesizer",
    payload: unknown,
    deps: string[],
  ) => {
    const [task] = await stack.handle.db
      .insert(tasks)
      .values({
        runId,
        key,
        role,
        spec: {},
        status: payload ? "succeeded" : "budget_stopped",
        maxAttempts: 3,
        tokenBudget: 1000,
      })
      .returning({ id: tasks.id });
    const id = task?.id as string;
    ids.set(key, id);
    for (const dep of deps) {
      await stack.handle.db
        .insert(taskDeps)
        .values({ runId, taskId: id, dependsOnTaskId: ids.get(dep) as string });
    }
    if (payload) {
      const [cp] = await stack.handle.db
        .insert(checkpoints)
        .values({
          taskId: id,
          version: 1,
          kind: "agent_output",
          author: role,
          payload,
          payloadHash: `${randomUUID()}`,
        })
        .returning({ id: checkpoints.id });
      await stack.handle.pool.query("update tasks set current_checkpoint_id = $1 where id = $2", [
        cp?.id,
        id,
      ]);
    }
    return id;
  };
  const finding = {
    claims: [
      { id: "c1", text: HOSTILE, citations: [cite], provenance: "agent" },
      { id: "c2", text: "Owner claim", citations: [cite], provenance: "owner" },
    ],
    dropped: [{ id: "d1", text: "Dropped claim", reason: "quote not in passage" }],
  };
  const research = await add("research-1", "researcher", finding, ["plan"]);
  await stack.handle.db.insert(attempts).values({
    taskId: research,
    runId,
    attemptNo: 1,
    workerId: "w-e2e",
    status: "succeeded",
  });
  if (status === "completed") {
    await add(
      "critic-1",
      "critic",
      {
        verdicts: [
          { claimId: "c1", verdict: "unsupported", rationale: "thin" },
          { claimId: "c2", verdict: "contradicted", rationale: "p-1 disagrees" },
        ],
      },
      ["research-1"],
    );
    await add(
      "synth-1",
      "synthesizer",
      {
        title: "Market report",
        summary: "Summary text",
        sections: [{ heading: "Growth", body: HOSTILE, citations: [cite] }],
        openQuestions: [{ text: "Why the gap?", passages: [cite] }],
      },
      ["critic-1"],
    );
  } else {
    await add("synth-1", "synthesizer", null, ["research-1"]);
  }
  await stack.handle.pool.query("update runs set status = $1 where id = $2", [status, runId]);
  return runId;
}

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

test("report shows chips, the passage panel with the highlighted quote, and renders no hostile markup", async ({
  page,
}) => {
  const runId = await seedRun("completed");
  await page.goto(`/runs/${runId}/report`);
  await expect(page.getByRole("note")).toContainText("Synthetic data");
  const growth = page.getByRole("region", { name: "Growth" });
  await expect(growth.getByText("Plain paragraph survives.")).toBeVisible();
  expect(await page.locator("main script, main img").count()).toBe(0);
  expect(
    await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned),
  ).toBeUndefined();
  const chip = growth.getByRole("button", { name: "doc-1/p-1" });
  await chip.focus();
  await page.keyboard.press("Enter");
  const panel = page.getByRole("dialog", { name: "Passage p-1" });
  await expect(panel).toBeFocused();
  await expect(panel.getByText("Quarterly update")).toBeVisible();
  await expect(panel.locator("mark")).toHaveText(QUOTE);
  expect(await serious(page)).toEqual([]);
  await shoot(page, "report");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(chip).toBeFocused();
  await expect(
    page.getByRole("region", { name: "Open questions" }).getByRole("button"),
  ).toHaveCount(1);
});

test("a stopped run shows Partial results with kept checkpoints and the task page shows its history", async ({
  page,
}) => {
  const runId = await seedRun("budget_stopped");
  await page.goto(`/runs/${runId}/report`);
  await expect(page.getByRole("heading", { name: "Partial results" })).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Kept checkpoints" }).getByRole("link", { name: "research-1" }),
  ).toBeVisible();
  expect(await serious(page)).toEqual([]);
  await page.getByRole("link", { name: "research-1" }).click();
  await expect(page.getByRole("list", { name: "Attempts" }).getByText("w-e2e")).toBeVisible();
  await expect(page.getByRole("list", { name: "Versions" }).getByText("current")).toBeVisible();
  await expect(page.getByText("edited by owner")).toBeVisible();
  await expect(page.getByRole("region", { name: "Dropped claims" })).toContainText(
    "quote not in passage",
  );
  expect(await serious(page)).toEqual([]);
  await shoot(page, "task-detail");
});

test("an unknown task key is a 404", async ({ page }) => {
  const runId = await seedRun("completed");
  await page.goto(`/runs/${runId}/tasks/not-a-task`);
  await expect(page.getByText("This page does not exist")).toBeVisible();
});
