import { randomUUID } from "node:crypto";
import { isLocalUrl } from "@orchestrator/shared";
import { Pool } from "pg";
import { createDb, type DbHandle } from "../db/client";
import { runMigrations } from "../db/migrate";

export function assertLocalDatabaseUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("DATABASE_URL_TEST is not a valid URL");
  }
  if (!isLocalUrl(url)) {
    throw new Error(
      `Refusing to run tests against non-local host "${parsed.hostname}"; DATABASE_URL_TEST must be localhost`,
    );
  }
  return parsed;
}

export function withDatabase(url: string, database: string): string {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

async function adminQuery(testUrl: string, statement: string): Promise<void> {
  const admin = new Pool({ connectionString: testUrl, max: 1 });
  try {
    await admin.query(statement);
  } finally {
    await admin.end();
  }
}

export async function buildTemplate(testUrl: string): Promise<string> {
  assertLocalDatabaseUrl(testUrl);
  const name = `ao_template_${process.pid}_${Date.now()}`;
  await adminQuery(testUrl, `create database ${ident(name)}`);
  await runMigrations(withDatabase(testUrl, name));
  return name;
}

export async function dropDatabase(testUrl: string, name: string): Promise<void> {
  assertLocalDatabaseUrl(testUrl);
  await adminQuery(testUrl, `drop database if exists ${ident(name)} with (force)`);
}

export type TestDatabase = DbHandle & {
  name: string;
  url: string;
  close(): Promise<void>;
};

export async function createTestDatabase(opts: { max?: number } = {}): Promise<TestDatabase> {
  const testUrl = process.env.DATABASE_URL_TEST;
  const template = process.env.AO_TEMPLATE_DB;
  if (!testUrl || !template) {
    throw new Error(
      "DATABASE_URL_TEST is not set; start Postgres (docker compose up -d --wait db)",
    );
  }
  assertLocalDatabaseUrl(testUrl);
  const name = `ao_test_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  await adminQuery(testUrl, `create database ${ident(name)} template ${ident(template)}`);
  const url = withDatabase(testUrl, name);
  const handle = createDb(url, { max: opts.max ?? 10 });
  return {
    ...handle,
    name,
    url,
    close: async () => {
      await handle.pool.end();
      await dropDatabase(testUrl, name);
    },
  };
}
