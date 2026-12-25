import { expect, test, withStack } from "./harness";
import {
  eventAt,
  newestRecordingDate,
  PROBE_SCRIPT,
  readProbe,
  rows,
  startScenario,
} from "./support/helpers";

const stack = withStack();

type Citation = { documentId: string; passageId: string; quote: string };
type Report = { sections: { heading: string; citations: Citation[] }[] };

test("a market-demo run plans, fans out in parallel, completes and cites its sources", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.addInitScript(PROBE_SCRIPT);
  const runId = await startScenario(page, "market-demo");
  await expect(page.getByText(/Completed$/).first()).toBeVisible({ timeout: 90_000 });

  const probe = await readProbe(page);
  const planAt = await eventAt(stack.handle, runId, "plan.created");
  expect(probe.planShownAt, "the plan never reached the DOM").not.toBeNull();
  const planDelay = (probe.planShownAt as number) - planAt;
  expect(planDelay).toBeGreaterThanOrEqual(0);
  expect(planDelay).toBeLessThanOrEqual(2000);

  const nodes = await page.getByTestId("dag-view").getByRole("link").count();
  const [{ n: taskCount }] = await rows<{ n: number }>(
    stack.handle,
    "select count(*)::int as n from tasks where run_id = $1",
    [runId],
  );
  expect(nodes).toBe(taskCount);
  expect(nodes).toBeGreaterThanOrEqual(6);
  expect(nodes).toBeLessThanOrEqual(20);

  const [{ overlap }] = await rows<{ overlap: number }>(
    stack.handle,
    `select max(c)::int as overlap from (
       select (select count(*) from attempts b where b.run_id = a.run_id and b.started_at <= a.started_at
               and (b.ended_at is null or b.ended_at > a.started_at)) as c
       from attempts a where a.run_id = $1) x`,
    [runId],
  );
  expect(overlap).toBeGreaterThanOrEqual(4);
  expect(probe.maxRunning).toBeGreaterThanOrEqual(4);

  const statuses = await rows<{ status: string; n: number }>(
    stack.handle,
    "select status, count(*)::int as n from tasks where run_id = $1 group by status",
    [runId],
  );
  expect(statuses).toEqual([{ status: "succeeded", n: taskCount }]);
  const list = page.getByRole("list", { name: "Tasks in dependency order" }).getByRole("listitem");
  await expect(list).toHaveCount(taskCount);
  await expect(list.filter({ hasText: "Succeeded" })).toHaveCount(taskCount);

  await expect(page.getByText("Synthetic data", { exact: true })).toBeVisible();
  await expect(page.getByText("AI: replay", { exact: true })).toBeVisible();
  await expect(page.getByText(`Recorded ${newestRecordingDate()}`, { exact: true })).toBeVisible();

  const [synth] = await rows<{ payload: Report }>(
    stack.handle,
    `select c.payload from checkpoints c join tasks t on t.id = c.task_id
     where t.run_id = $1 and t.role = 'synthesizer' order by c.version desc limit 1`,
    [runId],
  );
  const report = synth?.payload as Report;
  expect(report.sections.length).toBeGreaterThan(0);
  expect(report.sections.every((s) => s.citations.length > 0)).toBe(true);
  const [{ uncited }] = await rows<{ uncited: number }>(
    stack.handle,
    `select count(*)::int as uncited from checkpoints c join tasks t on t.id = c.task_id,
       jsonb_array_elements(c.payload -> 'claims') claim
     where t.run_id = $1 and t.role = 'researcher' and jsonb_array_length(claim -> 'citations') = 0`,
    [runId],
  );
  expect(uncited).toBe(0);

  await page.goto(`/runs/${runId}/report`);
  const named = report.sections.map((s) => s.heading);
  for (const [i, section] of report.sections.entries()) {
    const region = page.getByRole("region", { name: named[i] as string, exact: true }).first();
    await expect(region.getByRole("button")).toHaveCount(section.citations.length);
  }

  const first = report.sections[0]?.citations[0] as Citation;
  const heading = report.sections[0]?.heading as string;
  await page
    .getByRole("region", { name: heading, exact: true })
    .first()
    .getByRole("button", { name: `${first.documentId}/${first.passageId}` })
    .first()
    .click();
  const panel = page.getByRole("dialog", { name: `Passage ${first.passageId}` });
  await expect(panel).toBeVisible();
  await expect(panel.locator("mark")).toHaveText(first.quote);
  await expect(panel.getByText("Quote not found in the passage text.")).toHaveCount(0);
});
