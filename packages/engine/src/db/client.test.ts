import { describe, expect, it } from "vitest";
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
