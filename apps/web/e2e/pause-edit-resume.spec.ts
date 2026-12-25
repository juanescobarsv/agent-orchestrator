import { editCheckpoint } from "@orchestrator/engine";
import type { Page } from "@playwright/test";
import { expect, test, withStack } from "./harness";
import { epochMs, rows, startScenario } from "./support/helpers";

const stack = withStack();
const EDIT = "qualify-first-claim";

type Claim = { id: string; text: string };

const taskRow = (page: Page, key: string) =>
  page
    .getByRole("list", { name: "Tasks in dependency order" })
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: key, exact: true }) });

const keys = async (sql: string, runId: string) =>
  (await rows<{ key: string }>(stack.handle, sql, [runId])).map((r) => r.key).sort();

test("pause, curated edit and resume re-run exactly the dependents and claim nothing while paused", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const runId = await startScenario(page, "market-demo");

  await expect(taskRow(page, "research-1").getByText("Succeeded")).toBeVisible({ timeout: 60_000 });
  await expect(taskRow(page, "critic-1").getByText("Succeeded")).toBeVisible({ timeout: 60_000 });
  const [{ original }] = await rows<{ original: { claims: Claim[] } }>(
    stack.handle,
    `select c.payload as original from checkpoints c join tasks t on t.id = c.task_id
     where t.run_id = $1 and t.key = 'research-1' order by c.version desc limit 1`,
    [runId],
  );
  const [{ versionBefore }] = await rows<{ versionBefore: number }>(
    stack.handle,
    `select max(c.version)::int as "versionBefore" from checkpoints c join tasks t on t.id = c.task_id
     where t.run_id = $1 and t.key = 'research-1'`,
    [runId],
  );

  // An edit on a run that is not paused is rejected by the engine and offered by no control.
  await expect(page.getByRole("button", { name: "Pause" })).toBeEnabled();
  await expect(
    editCheckpoint(stack.handle.db, {
      runId,
      taskKey: "research-1",
      baseVersion: versionBefore,
      payload: original,
    }),
  ).rejects.toMatchObject({ code: "invalid_status" });
  await page.goto(`/runs/${runId}/tasks/research-1`);
  await expect(page.getByRole("button", { name: "Edit checkpoint" })).toBeDisabled();
  await expect(page.getByText("Pause the run to edit a checkpoint.")).toBeVisible();
  const [{ rejected }] = await rows<{ rejected: number }>(
    stack.handle,
    `select count(*)::int as rejected from checkpoints c join tasks t on t.id = c.task_id
     where t.run_id = $1 and c.kind = 'human_edit'`,
    [runId],
  );
  expect(rejected).toBe(0);

  await page.goBack();
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByText(/Paused$/).first()).toBeVisible({ timeout: 30_000 });

  await page.goto(`/runs/${runId}/tasks/research-1`);
  const editStart = Date.now();
  await page.getByRole("button", { name: "Edit checkpoint" }).click();
  await page.getByLabel("Curated edit").selectOption(EDIT);
  await page.getByRole("button", { name: "Save edit" }).click();
  const saved = page.getByRole("status");
  await expect(saved).toContainText(`Saved v${versionBefore + 1}.`);

  const [{ editVersion }] = await rows<{ editVersion: number }>(
    stack.handle,
    `select c.version as "editVersion" from checkpoints c join tasks t on t.id = c.task_id
     where t.run_id = $1 and t.key = 'research-1' and c.kind = 'human_edit'`,
    [runId],
  );
  expect(editVersion).toBe(versionBefore + 1);

  const diff = page.getByRole("region", { name: `Edit v${editVersion}` });
  const first = original.claims[0]?.text as string;
  await expect(diff).toContainText(first.slice(0, 60));
  await expect(diff).toContainText(`Preliminary estimate: ${first.slice(0, 40)}`);
  await expect(diff).toContainText("by owner");
  const stamp = new Date((await diff.locator("time").getAttribute("datetime")) as string).getTime();
  expect(stamp).toBeGreaterThanOrEqual(editStart - 60_000);
  expect(stamp).toBeLessThanOrEqual(Date.now());

  const dependents = await keys(
    `with recursive d as (
       select td.task_id as id from task_deps td
       where td.depends_on_task_id = (select id from tasks where run_id = $1 and key = 'research-1')
       union select td.task_id from task_deps td join d on td.depends_on_task_id = d.id)
     select t.key from tasks t where t.id in (select id from d)`,
    runId,
  );
  const [{ editedAt }] = await rows<{ editedAt: number }>(
    stack.handle,
    `select ${epochMs("at")} as "editedAt" from events where run_id = $1 and type = 'finding.edited'`,
    [runId],
  );
  const doneBeforeEdit = await rows<{ key: string }>(
    stack.handle,
    `select distinct t.key from attempts a join tasks t on t.id = a.task_id
     where a.run_id = $1 and a.status = 'succeeded' and ${epochMs("a.ended_at")} < $2`,
    [runId, editedAt],
  ).then((r) => r.map((x) => x.key));
  const expected = dependents.filter((k) => doneBeforeEdit.includes(k)).sort();
  expect(expected).toContain("critic-1");
  const staleText = (await saved.textContent()) as string;
  expect(staleText.split("Stale: ")[1]?.replace(/\.$/, "").split(", ").sort()).toEqual(expected);

  await page.goto(`/runs/${runId}`);
  await page.getByRole("button", { name: "Resume" }).click();
  await expect(page.getByText(/Completed$/).first()).toBeVisible({ timeout: 90_000 });

  const reattempted = await keys(
    `select distinct t.key from attempts a join tasks t on t.id = a.task_id
     where a.run_id = $1 and a.attempt_no > 1
       and exists (select 1 from attempts p where p.task_id = a.task_id and p.status = 'succeeded' and p.attempt_no < a.attempt_no)`,
    runId,
  );
  expect(reattempted).toEqual(expected);

  const seqOf = async (type: string) =>
    (
      await rows<{ seq: number }>(
        stack.handle,
        "select seq::int as seq from events where run_id = $1 and type = $2 order by seq",
        [runId, type],
      )
    ).map((r) => r.seq);
  const [pausedSeq] = await seqOf("run.paused");
  const [resumedSeq] = await seqOf("run.resumed");
  expect(pausedSeq).toBeDefined();
  expect(resumedSeq).toBeGreaterThan(pausedSeq as number);
  const claims = await seqOf("task.claimed");
  expect(claims.filter((s) => s > (pausedSeq as number) && s < (resumedSeq as number))).toEqual([]);
  expect(claims.filter((s) => s < (pausedSeq as number)).length).toBeGreaterThan(0);
  expect(claims.filter((s) => s > (resumedSeq as number)).length).toBeGreaterThanOrEqual(
    expected.length,
  );

  await page.goto(`/runs/${runId}/tasks/research-1`);
  const marked = page.getByRole("list", { name: "Claims" }).getByRole("listitem").first();
  await expect(marked).toContainText("edited by owner");
  await expect(marked).toContainText("Preliminary estimate:");
  await expect(
    page.getByRole("list", { name: "Versions" }).getByText("edited by owner"),
  ).toBeVisible();
});
