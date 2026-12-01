import AxeBuilder from "@axe-core/playwright";
import { expect, test, withStack } from "./harness";

const stack = withStack({ worker: false });

for (const theme of ["light", "dark"] as const) {
  test(`the empty run list is designed and accessible in ${theme}`, async ({ page }) => {
    const client = await stack.handle.pool.connect();
    try {
      await client.query("set session_replication_role = replica");
      await client.query("delete from runs");
    } finally {
      client.release();
    }
    await page.addInitScript((t) => localStorage.setItem("ao-theme", t), theme);
    await page.goto("/");
    await expect(page.getByTestId("runs-empty")).toContainText("No runs yet");
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.filter((v) => ["serious", "critical"].includes(v.impact ?? ""))).toEqual([]);
  });
}
