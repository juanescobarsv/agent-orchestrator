import { expect, test, withStack } from "./harness";
import { epochMs, rows } from "./support/helpers";

const stack = withStack({ worker: false });

const count = (n: number) => n.toLocaleString("en-US");
const usd = (v: string) => `$${Number(v).toFixed(4)}`;
const duration = (ms: number) =>
  ms < 60_000
    ? `${(ms / 1000).toFixed(1)}s`
    : `${Math.floor(ms / 60_000)}m ${String(Math.round((ms % 60_000) / 1000)).padStart(2, "0")}s`;

test("telemetry of the seeded vendor-budget-stop run matches a SQL aggregate over attempts", async ({
  page,
}) => {
  const [run] = await rows<{ id: string; wall: number }>(
    stack.handle,
    `select id, (${epochMs("ended_at")} - ${epochMs("started_at")}) as wall from runs
     where seeded and scenario_id = 'vendor-budget-stop'`,
  );
  expect(run).toBeDefined();
  const runId = run?.id as string;
  const [paused] = await rows<{ n: number }>(
    stack.handle,
    "select count(*)::int as n from events where run_id = $1 and type in ('run.paused', 'run.resumed')",
    [runId],
  );
  expect(paused?.n).toBe(0);

  const attempts = await rows<{ status: string; attempt_no: number }>(
    stack.handle,
    "select status, attempt_no from attempts where run_id = $1",
    [runId],
  );
  const failed = attempts.filter((a) => a.status === "failed").length;
  const retried = attempts.filter((a) => a.status === "succeeded" && a.attempt_no > 1).length;
  const stopped = attempts.filter((a) => a.status === "budget_stopped").length;
  expect([failed, retried, stopped]).toEqual([1, 1, 1]);

  await page.goto(`/runs/${runId}/telemetry`);
  const table = page.getByRole("table", { name: "Attempts, one row per waterfall bar" });
  const tableRows = table.locator("tbody tr");
  await expect(tableRows).toHaveCount(attempts.length);
  const bars = page.getByTestId("waterfall").locator(".wf-duration .recharts-bar-rectangle");
  await expect(bars).toHaveCount(attempts.length);
  await expect(page.getByText(`${attempts.length} attempts`, { exact: true })).toBeVisible();

  await expect(tableRows.filter({ hasText: "Failed" })).toHaveCount(failed);
  await expect(tableRows.filter({ hasText: "Succeeded on a later attempt" })).toHaveCount(retried);
  await expect(tableRows.filter({ hasText: "Budget stopped" })).toHaveCount(stopped);
  await expect(page.getByTestId("waterfall").locator('[fill="url(#wf-failed)"]')).toHaveCount(
    failed,
  );
  await expect(page.getByTestId("waterfall").locator('[fill="url(#wf-retried)"]')).toHaveCount(
    retried,
  );
  await expect(
    page.getByTestId("waterfall").locator('[fill="url(#wf-budget_stopped)"]'),
  ).toHaveCount(stopped);

  const [sum] = await rows<{
    input: string;
    output: string;
    cached: string;
    cost: string;
    sequential: number;
  }>(
    stack.handle,
    `select coalesce(sum(input_tokens), 0) as input, coalesce(sum(output_tokens), 0) as output,
            coalesce(sum(cached_tokens), 0) as cached, coalesce(sum(est_cost_usd), 0) as cost,
            coalesce(sum(${epochMs("ended_at")} - ${epochMs("started_at")}) filter (where status = 'succeeded'), 0) as sequential
     from attempts where run_id = $1`,
    [runId],
  );
  const total = page.getByTestId("agent-row-Run total");
  await expect(total.getByRole("cell").nth(0)).toHaveText(count(attempts.length));
  await expect(total.getByRole("cell").nth(1)).toHaveText(count(Number(sum?.input)));
  await expect(total.getByRole("cell").nth(2)).toHaveText(count(Number(sum?.output)));
  await expect(total.getByRole("cell").nth(3)).toHaveText(count(Number(sum?.cached)));
  await expect(total.getByRole("cell").nth(4)).toHaveText(usd(sum?.cost as string));
  expect(Number(sum?.input) + Number(sum?.output)).toBeGreaterThan(0);
  await expect(page.getByTestId("stat-cost")).toHaveText(usd(sum?.cost as string));
  await expect(
    page.getByText(`${count(Number(sum?.input) + Number(sum?.output))} tokens`, { exact: true }),
  ).toBeVisible();

  await expect(page.getByTestId("stat-wall")).toContainText(duration(run?.wall as number));
  await expect(page.getByTestId("stat-sequential")).toContainText(
    duration(sum?.sequential as number),
  );
  const ratio = (sum?.sequential as number) / (run?.wall as number);
  await expect(page.getByTestId("stat-ratio")).toContainText(ratio.toFixed(2));
});
