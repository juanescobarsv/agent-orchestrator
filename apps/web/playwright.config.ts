import { defineConfig, devices } from "@playwright/test";

/**
 * Each spec file runs in one worker against its own stack (see e2e/harness.ts), so specs
 * never share a database. Global setup builds the production bundle unless E2E_SKIP_BUILD=1.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: process.env.CI ? 2 : 3,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? "github" : "list",
  use: { trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
