import { buildTemplate, dropDatabase } from "./db-harness";

let template: string | undefined;

export async function setup(): Promise<void> {
  const testUrl = process.env.DATABASE_URL_TEST;
  if (!testUrl) {
    if (process.env.CI) throw new Error("DATABASE_URL_TEST is required in CI");
    console.warn("DATABASE_URL_TEST not set: database integration tests are skipped");
    return;
  }
  template = await buildTemplate(testUrl);
  process.env.AO_TEMPLATE_DB = template;
}

export async function teardown(): Promise<void> {
  const testUrl = process.env.DATABASE_URL_TEST;
  if (testUrl && template) await dropDatabase(testUrl, template);
}
