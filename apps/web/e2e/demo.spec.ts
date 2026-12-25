import { expect, test, withStack } from "./harness";
import { rows } from "./support/helpers";

const stack = withStack({ worker: false, env: { PUBLIC_DEMO: "1" } });

const count = async () =>
  (
    await rows<{ n: number }>(
      stack.handle,
      "select (select count(*) from runs)::int + (select count(*) from events)::int as n",
    )
  )[0]?.n;

test("demo mode: banner, replay of a recorded run, read pages, and no external request", async ({
  page,
}) => {
  const external: string[] = [];
  page.on("request", (r) => {
    if (!r.url().startsWith(stack.origin) && !r.url().startsWith("data:")) external.push(r.url());
  });
  await page.goto("/");
  await expect(page.getByTestId("demo-banner")).toHaveText("Public demo: read-only, recorded data");
  await expect(page.getByRole("button", { name: "Start run" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reset demo" })).toHaveCount(0);

  await page.getByLabel("Recorded scenario").selectOption("market-demo");
  await page.getByRole("button", { name: "Replay run" }).click();
  await page.waitForURL(/\/runs\/[0-9a-f-]{36}\?replay=1$/);
  const events = page.getByRole("list", { name: "Run events" }).getByRole("listitem");
  await expect(page.getByTestId("replay-note")).toContainText("the recorded speed");
  const early = await events.count();
  await expect.poll(() => events.count(), { timeout: 15_000 }).toBeGreaterThan(early);
  await page.getByRole("button", { name: "Skip to end" }).click();
  await expect(events.last()).toContainText("run.completed");
  await expect(page.getByTestId("demo-banner")).toBeVisible();
  await expect(page.getByTestId("dag-view").getByRole("link").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /pause|resume/i })).toHaveCount(0);

  await page.getByRole("link", { name: "Report" }).click();
  await expect(page).toHaveURL(/\/report$/);
  await expect(page.getByTestId("demo-banner")).toBeVisible();
  expect(external).toEqual([]);
});

test("demo mode: a mutation is refused with 403 demo_read_only and changes no row", async ({
  request,
  page,
}) => {
  const before = await count();
  const [run] = await rows<{ id: string }>(
    stack.handle,
    "select id from runs where seeded limit 1",
  );
  const id = run?.id as string;
  for (const path of ["/api/demo/reset", `/api/runs/${id}/drain`, "/"]) {
    const res = await request.post(`${stack.origin}${path}`, { headers: { "next-action": "00" } });
    expect(res.status(), path).toBe(403);
    expect(await res.json()).toEqual({ error: "demo_read_only" });
  }
  await page.goto(`/runs/${id}`);
  expect(await count()).toBe(before);
});

test("demo mode: an unknown scenario gets the recorded-examples message, never a run", async ({
  request,
}) => {
  const before = await count();
  const res = await request.get(`${stack.origin}/api/replay?scenario=write-me-a-poem`);
  expect(res.status()).toBe(404);
  const body = (await res.json()) as { error: string; message: string };
  expect(body.error).toBe("no_recording");
  expect(body.message).toMatch(/replays recorded examples/);
  expect(await count()).toBe(before);
});

test("demo mode: one client gets 429 after the page limit, another client is still served", async ({
  request,
}) => {
  const visit = (ip: string) =>
    request.get(`${stack.origin}/api/health`, { headers: { "x-real-ip": ip } });
  const statuses: number[] = [];
  for (let i = 0; i < 13; i++)
    statuses.push(
      ...(await Promise.all(Array.from({ length: 50 }, () => visit("203.0.113.9")))).map((r) =>
        r.status(),
      ),
    );
  // 650 requests cross at most one minute boundary, so at least 50 are over the limit of 300.
  expect(statuses.filter((s) => s === 200).length).toBeGreaterThanOrEqual(300);
  expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(50);
  expect((await visit("203.0.113.10")).status()).toBe(200);
});
