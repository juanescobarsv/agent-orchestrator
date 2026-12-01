import { describe, expect, it } from "vitest";
import { Pool } from "pg";
import { assertLocalDatabaseUrl, createTestDatabase, endPoolWhenClosed } from "./db-harness";
import { runMigrations } from "../db/migrate";

const hasDb = Boolean(process.env.DATABASE_URL_TEST);

describe("assertLocalDatabaseUrl", () => {
  it("accepts local hosts", () => {
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      expect(assertLocalDatabaseUrl(`postgres://u:p@${host}:5432/db`).hostname).toBeTruthy();
    }
  });

  it("refuses a non-local host", () => {
    const host = ["db", "example", "invalid"].join(".");
    expect(() => assertLocalDatabaseUrl(`postgres://u:p@${host}:5432/db`)).toThrow(/non-local/);
  });

  it("refuses a host override in the query string", () => {
    const host = ["db", "example", "invalid"].join(".");
    expect(() => assertLocalDatabaseUrl(`postgres://u:p@localhost/db?host=${host}`)).toThrow(
      /non-local/,
    );
  });

  it("refuses an unparseable url", () => {
    expect(() => assertLocalDatabaseUrl("not a url")).toThrow(/not a valid URL/);
  });
});

describe.skipIf(!hasDb)("test databases", () => {
  it("clones the migrated template per call", async () => {
    const a = await createTestDatabase();
    const b = await createTestDatabase();
    try {
      expect(a.name).not.toBe(b.name);
      const { rows } = await a.pool.query("select count(*)::int as n from runs");
      expect(rows[0].n).toBe(0);
    } finally {
      await a.close();
      await b.close();
    }
  });

  it("migrates twice without changing anything", async () => {
    const t = await createTestDatabase();
    try {
      const count = async () =>
        (await t.pool.query("select count(*)::int as n from drizzle.__drizzle_migrations")).rows[0]
          .n as number;
      const before = await count();
      await runMigrations(t.url);
      await runMigrations(t.url);
      expect(before).toBeGreaterThan(0);
      expect(await count()).toBe(before);
    } finally {
      await t.close();
    }
  });

  it("endPoolWhenClosed resolves only after every pooled client has closed", async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL_TEST, max: 8 });
    const closed: boolean[] = [];
    pool.on("connect", (client) => {
      const i = closed.push(false) - 1;
      client.once("end", () => {
        closed[i] = true;
      });
    });
    const end = endPoolWhenClosed(pool);
    await Promise.all(Array.from({ length: 8 }, () => pool.query("select pg_sleep(0.01)")));
    await end();
    expect(closed).toHaveLength(8);
    expect(closed.every(Boolean)).toBe(true);
  });
});
