import {
  appendEventTx,
  createDb,
  createRun,
  taskDeps,
  tasks,
  type DbHandle,
} from "@orchestrator/engine";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const url = process.env.DATABASE_URL;
let handle: DbHandle;

type Role = "lead" | "researcher" | "critic" | "analyst" | "synthesizer";
type Node = { key: string; role: Role; dependsOn: string[] };
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const PLAN: Node[] = [
  { key: "plan", role: "lead", dependsOn: [] },
  ...range(4).map((i): Node => ({ key: `research-${i}`, role: "researcher", dependsOn: ["plan"] })),
  ...range(4).map(
    (i): Node => ({ key: `critic-${i}`, role: "critic", dependsOn: [`research-${i}`] }),
  ),
  ...range(3).map(
    (i): Node => ({
      key: `analysis-${i}`,
      role: "analyst",
      dependsOn: [`critic-${i}`, `critic-${i + 1}`],
    }),
  ),
  { key: "synth-1", role: "synthesizer", dependsOn: ["analysis-1", "analysis-2", "analysis-3"] },
  { key: "synth-2", role: "synthesizer", dependsOn: ["synth-1"] },
  { key: "synth-3", role: "synthesizer", dependsOn: ["synth-2"] },
];

test.skip(!url, "DATABASE_URL is required");
test.beforeAll(() => {
  handle = createDb(url as string, { max: 2 });
});
test.afterAll(async () => {
  await handle?.pool.end();
});

test("start a run from the picker lands on a planning run with the plan task alone", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start run" }).click();
  await page.waitForURL(/\/runs\/[0-9a-f-]{36}$/);
  const dag = page.getByTestId("dag-view");
  await expect(dag.getByRole("link")).toHaveCount(1);
  await expect(dag.getByRole("link", { name: /plan/ })).toBeVisible();
  const serious = (await new AxeBuilder({ page }).analyze()).violations.filter((v) =>
    ["serious", "critical"].includes(v.impact ?? ""),
  );
  expect(serious).toEqual([]);
});

test("a materialized fallback plan shows every task node and the fallback label", async ({
  page,
}) => {
  const plan = { tasks: PLAN };
  const { runId, planTaskId } = await createRun(handle.db, {
    template: "market-analysis",
    corpusVersion: "e2e",
    provider: "replay",
  });
  const ids = new Map<string, string>([["plan", planTaskId]]);
  for (const t of plan.tasks.filter((x) => x.key !== "plan")) {
    const [row] = await handle.db
      .insert(tasks)
      .values({
        runId,
        key: t.key,
        role: t.role,
        spec: { key: t.key },
        status: "blocked",
        maxAttempts: 3,
        tokenBudget: 1000,
      })
      .returning({ id: tasks.id });
    ids.set(t.key, row?.id as string);
  }
  for (const t of plan.tasks) {
    for (const dep of t.dependsOn) {
      await handle.db
        .insert(taskDeps)
        .values({ runId, taskId: ids.get(t.key) as string, dependsOnTaskId: ids.get(dep) as string });
    }
  }
  await handle.db.transaction((tx) =>
    appendEventTx(tx, { runId, type: "plan.created", payload: { source: "fallback" } }),
  );

  await page.goto(`/runs/${runId}`);
  await expect(page.getByTestId("dag-view").getByRole("link")).toHaveCount(15);
  await expect(page.getByRole("list", { name: "Tasks in dependency order" }).getByRole("listitem")).toHaveCount(
    plan.tasks.length,
  );
  await expect(page.getByText("fallback plan")).toBeVisible();
  const serious = (await new AxeBuilder({ page }).analyze()).violations.filter((v) =>
    ["serious", "critical"].includes(v.impact ?? ""),
  );
  expect(serious).toEqual([]);
});

test("an unknown run id shows the 404 page", async ({ page }) => {
  await page.goto("/runs/00000000-0000-4000-8000-000000000000");
  await expect(page.getByText("This page does not exist")).toBeVisible();
});
