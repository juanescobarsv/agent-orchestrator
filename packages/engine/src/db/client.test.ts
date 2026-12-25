import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "../testing/db-harness";
import { createDb } from "./client";

describe("createDb", () => {
  it("rejects instead of hanging when the host is unreachable and a timeout is set", async () => {
    const { pool } = createDb("postgres://u:p@10.255.255.1:5432/db", {
      connectionTimeoutMillis: 1500,
    });
    try {
      await expect(pool.query("select 1")).rejects.toThrow();
    } finally {
      await pool.end();
    }
  }, 10_000);
});

describe.skipIf(!process.env.DATABASE_URL_TEST)("createDb readOnly", () => {
  it("rejects writes on every pooled connection and still reads", async () => {
    const url = process.env.DATABASE_URL_TEST as string;
    const { pool } = createDb(url, { max: 3, readOnly: true });
    try {
      const attempt = () => pool.query("create temp table demo_write_probe (x int)");
      const results = await Promise.allSettled([attempt(), attempt(), attempt()]);
      for (const r of results) {
        expect(r.status).toBe("rejected");
        expect((r as PromiseRejectedResult).reason).toMatchObject({ code: "25006" });
      }
      expect((await pool.query("select 1 as ok")).rows[0]).toEqual({ ok: 1 });
    } finally {
      await pool.end();
    }
  });

  it("writes normally when readOnly is off", async () => {
    const url = process.env.DATABASE_URL_TEST as string;
    const { pool } = createDb(url, { max: 1 });
    try {
      await expect(pool.query("create temp table demo_write_probe (x int)")).resolves.toBeDefined();
    } finally {
      await pool.end();
    }
  });
});

describe.skipIf(!process.env.DATABASE_URL_TEST)("createDb lost connections", () => {
  let t: TestDatabase;
  beforeEach(async () => {
    t = await createTestDatabase({ max: 1 });
  });
  afterEach(async () => {
    await t?.close();
  });

  const dropNextConnection = () =>
    t.pool.once("acquire", (client) => {
      const { connection } = client as unknown as {
        connection: { stream: { destroy(): void } };
      };
      connection.stream.destroy();
    });

  it("gets its pool slot back when the connection is lost before begin", async () => {
    dropNextConnection();
    await expect(t.db.transaction(async () => "unreachable")).rejects.toThrow();
    // The pool has one slot, so this waits forever if the lost connection still holds it.
    const next = await Promise.race([
      t.pool.query("select 1 as one"),
      new Promise((resolve) => setTimeout(resolve, 2_000, "no free slot")),
    ]);
    expect(next).toMatchObject({ rows: [{ one: 1 }] });
  });

  it("gets its pool slot back when the connection is lost inside a transaction", async () => {
    const lost = t.db.transaction(async (tx) => {
      await tx.execute("select pg_terminate_backend(pg_backend_pid())");
    });
    await expect(lost).rejects.toThrow();
    expect((await t.pool.query("select 1 as one")).rows).toEqual([{ one: 1 }]);
  });
});
