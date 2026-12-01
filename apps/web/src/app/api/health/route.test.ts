import { beforeEach, describe, expect, it, vi } from "vitest";

const pingDb = vi.fn();
vi.mock("@/server/db", () => ({ pingDb: () => pingDb() }));

import { GET } from "./route";

beforeEach(() => {
  pingDb.mockReset();
});

describe("GET /api/health", () => {
  it("returns 200 with db ok when the database answers", async () => {
    pingDb.mockResolvedValue(undefined);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ db: "ok" });
  });

  it("returns 503 when the database is unreachable", async () => {
    pingDb.mockRejectedValue(new Error("connect ECONNREFUSED"));
    const lines: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((l: string) => void lines.push(l));
    const res = await GET();
    spy.mockRestore();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ db: "down" });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({
      level: "error",
      event: "health.db_unreachable",
    });
    expect(lines.join("")).not.toContain("ECONNREFUSED");
  });
});
