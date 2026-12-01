import { appendEvent, createDb, createRun, type DbHandle } from "@orchestrator/engine";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const url = process.env.DATABASE_URL;
let handle: DbHandle;

test.skip(!url, "DATABASE_URL is required");
test.beforeAll(() => {
  handle = createDb(url as string, { max: 2 });
});
test.afterAll(async () => {
  await handle?.pool.end();
});

async function newRun(status: string) {
  const { runId } = await createRun(handle.db, {
    template: "market-analysis",
    corpusVersion: "e2e",
    provider: "replay",
  });
  await handle.pool.query("update runs set status = $1 where id = $2", [status, runId]);
  return runId;
}

test("a running run shows new events live, pauses, resumes and links to the report", async ({
  page,
}) => {
  const runId = await newRun("running");
  await page.goto(`/runs/${runId}`);
  const feed = page.getByRole("list", { name: "Run events" });
  await expect(feed.getByRole("listitem")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Report" })).toHaveAttribute(
    "href",
    `/runs/${runId}/report`,
  );

  await appendEvent(handle.db, { runId, type: "lease.expired" });
  await expect(feed.getByRole("listitem")).toHaveCount(2);
  await expect(feed).toContainText("lease.expired");

  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByRole("button", { name: "Resume" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Pause" })).toBeDisabled();
  await expect(feed).toContainText("run.pause_requested");

  const serious = (await new AxeBuilder({ page }).analyze()).violations.filter((v) =>
    ["serious", "critical"].includes(v.impact ?? ""),
  );
  expect(serious).toEqual([]);
  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    await page.screenshot({ path: `../../docs/screenshots/run-live-${theme}.png`, fullPage: true });
  }

  await page.getByRole("button", { name: "Resume" }).click();
  await expect(feed).toContainText("run.resumed");
  await expect(page.getByRole("button", { name: "Pause" })).toBeEnabled();
});

test("a terminal run keeps both controls disabled", async ({ page }) => {
  const runId = await newRun("completed");
  await page.goto(`/runs/${runId}`);
  await expect(page.getByRole("button", { name: "Pause" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Resume" })).toBeDisabled();
});

test("the live endpoint 404s for an unknown run, 400s for a bad cursor, and drain is 404 on the worker driver", async ({
  request,
}) => {
  const unknown = "00000000-0000-4000-8000-000000000000";
  expect((await request.get(`/api/runs/${unknown}/live`)).status()).toBe(404);
  const runId = await newRun("running");
  expect((await request.get(`/api/runs/${runId}/live?after=nope`)).status()).toBe(400);
  const live = await request.get(`/api/runs/${runId}/live?after=0`);
  expect((await live.json()).events.length).toBeGreaterThan(0);
  const drain = await request.post(`/api/runs/${runId}/drain`, {
    headers: { origin: "http://127.0.0.1:3100" },
  });
  expect(drain.status()).toBe(404);
});
