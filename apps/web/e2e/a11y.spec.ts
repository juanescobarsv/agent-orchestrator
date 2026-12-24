import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test, withStack } from "./harness";
import { createDb } from "@orchestrator/engine";
import { rows } from "./support/helpers";
import { withDatabase } from "./support/process";

const stack = withStack({ worker: false });

const THEMES = ["light", "dark"] as const;
type Theme = (typeof THEMES)[number];
const BLOCKING = ["serious", "critical"];

async function blocking(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations.filter((v) => BLOCKING.includes(v.impact ?? ""));
}

async function open(page: Page, path: string, theme: Theme) {
  await page.addInitScript((t) => localStorage.setItem("ao-theme", t), theme);
  await page.goto(path);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

async function targets(): Promise<{ name: string; path: string }[]> {
  const runs = await rows<{ id: string; status: string }>(
    stack.handle,
    "select id, status from runs order by status, id",
  );
  const done = runs.find((r) => r.status === "completed")?.id;
  const stopped = runs.find((r) => r.status === "budget_stopped")?.id;
  if (!done || !stopped) throw new Error("seed has no completed and budget_stopped run");
  const [task] = await rows<{ key: string }>(
    stack.handle,
    "select key from tasks where run_id = $1 and role = 'researcher' order by key limit 1",
    [done],
  );
  if (!task) throw new Error("no researcher task");
  return [
    { name: "run list", path: "/" },
    { name: "completed run", path: `/runs/${done}` },
    { name: "report", path: `/runs/${done}/report` },
    { name: "partial report", path: `/runs/${stopped}/report` },
    { name: "telemetry", path: `/runs/${done}/telemetry` },
    { name: "task", path: `/runs/${done}/tasks/${task.key}` },
    { name: "404", path: "/does-not-exist" },
    { name: "run 404", path: "/runs/00000000-0000-4000-8000-000000000000" },
  ];
}

for (const theme of THEMES) {
  test(`axe finds 0 serious or critical issues on every page in ${theme}`, async ({ page }) => {
    test.setTimeout(120_000);
    const pages = await targets();
    expect(pages.length).toBeGreaterThanOrEqual(8);
    for (const { name, path } of pages) {
      await open(page, path, theme);
      expect(await blocking(page), `${name} (${theme})`).toEqual([]);
    }
  });
}

test("the sweep can fail: a planted unlabeled image is reported", async ({ page }) => {
  await open(page, "/", "light");
  await page.evaluate(() => {
    document.body.insertAdjacentHTML(
      "beforeend",
      '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">',
    );
  });
  expect((await blocking(page)).map((v) => v.id)).toContain("image-alt");
});

test("a missing page renders the designed 404 with a way back", async ({ page }) => {
  const response = await page.goto("/does-not-exist");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  await page.getByRole("link", { name: "Back to runs" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("the page exposes an Open Graph image that resolves to a PNG", async ({ page, request }) => {
  await page.goto("/");
  const href = await page.locator('meta[property="og:image"]').getAttribute("content");
  expect(href).toBeTruthy();
  const res = await request.get(new URL(href as string).pathname);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("image/png");
  expect((await res.body()).length).toBeGreaterThan(1000);
});

test("the error state shows when the database goes away, in both themes", async ({ page }) => {
  test.setTimeout(120_000);
  const [{ name }] = await rows<{ name: string }>(
    stack.handle,
    "select current_database() as name",
  );
  const admin = createDb(withDatabase(process.env.DATABASE_URL_TEST as string, "postgres"), {
    max: 1,
  });
  try {
    await admin.pool.query(`alter database "${name}" with allow_connections false`);
    await admin.pool.query(
      "select pg_terminate_backend(pid) from pg_stat_activity where datname = $1",
      [name],
    );
  } finally {
    await admin.pool.end();
  }
  for (const theme of THEMES) {
    await open(page, "/", theme);
    await expect(page.getByRole("alert").filter({ hasText: "Could not load" })).toContainText(
      "Could not load this page",
    );
    expect(await blocking(page), `error (${theme})`).toEqual([]);
  }
});
