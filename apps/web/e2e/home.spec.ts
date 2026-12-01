import { expect, test, withStack } from "./harness";

withStack({ worker: false });

test("home page loads", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Runs" })).toBeVisible();
});
