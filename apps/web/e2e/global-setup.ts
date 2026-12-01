import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createDatabase, dropDatabase, ROOT, run, WEB_DIR, withDatabase } from "./support/process";

/** Builds the production bundle once, then a migrated and seeded template database that each spec clones. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const testUrl = process.env.DATABASE_URL_TEST;
  if (!testUrl) throw new Error("DATABASE_URL_TEST is required for e2e");
  // In CI turbo has just built the app; locally a stale bundle is the larger risk, so rebuild.
  const built = process.env.CI && existsSync(resolve(WEB_DIR, ".next/BUILD_ID"));
  if (process.env.E2E_SKIP_BUILD !== "1" && !built) run(["pnpm", "exec", "next", "build"], WEB_DIR);
  const template = `ao_e2e_template_${process.pid}_${Date.now()}`;
  const env = { DATABASE_URL: withDatabase(testUrl, template) };
  createDatabase(template);
  run(["pnpm", "db:migrate"], ROOT, env);
  run(["pnpm", "db:seed"], ROOT, env);
  process.env.AO_E2E_TEMPLATE = template;
  return async () => dropDatabase(template);
}
