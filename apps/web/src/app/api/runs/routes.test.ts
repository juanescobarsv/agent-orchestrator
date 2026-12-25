// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  driver: "request",
  known: new Set<string>(),
  getLiveRun: vi.fn(),
  drainRun: vi.fn(),
}));

vi.mock("@orchestrator/shared", async (orig) => ({
  ...(await orig<typeof import("@orchestrator/shared")>()),
  getEnv: () => ({ ENGINE_DRIVER: state.driver }),
}));
vi.mock("@orchestrator/engine", () => ({
  getLiveRun: state.getLiveRun,
  getRunSnapshot: async (_db: unknown, id: string) =>
    state.known.has(id) ? { run: { id } } : null,
}));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/runtime", () => ({ drainRun: state.drainRun }));

import { POST as drain } from "./[id]/drain/route";
import { GET as live } from "./[id]/live/route";

const ID = "11111111-1111-4111-8111-111111111111";
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const get = (id: string, query = "") =>
  live(new Request(`http://127.0.0.1:3000/api/runs/${id}/live${query}`), ctx(id));
const post = (id: string, headers: Record<string, string> = {}) =>
  drain(
    new Request(`http://127.0.0.1:3000/api/runs/${id}/drain`, {
      method: "POST",
      headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000", ...headers },
    }),
    ctx(id),
  );

beforeEach(() => {
  state.driver = "request";
  state.known = new Set([ID]);
  state.getLiveRun.mockReset();
  state.getLiveRun.mockImplementation(async (_db: unknown, id: string) =>
    id === ID ? { events: [], snapshot: null } : null,
  );
  state.drainRun.mockReset();
  state.drainRun.mockResolvedValue("completed");
});

describe("GET /api/runs/[id]/live", () => {
  it("passes the validated cursor and the run id to the query", async () => {
    const res = await get(ID, "?after=7");
    expect(res.status).toBe(200);
    expect(state.getLiveRun).toHaveBeenCalledWith({}, ID, 7);
  });

  it("defaults the cursor to 0", async () => {
    await get(ID);
    expect(state.getLiveRun).toHaveBeenCalledWith({}, ID, 0);
  });

  it.each(["abc", "-1", "1.5", "1e400", "2147483648"])(
    "rejects after=%s with 400",
    async (after) => {
      expect((await get(ID, `?after=${after}`)).status).toBe(400);
      expect(state.getLiveRun).not.toHaveBeenCalled();
    },
  );

  it("answers a database failure with a fixed 500 body that leaks nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.getLiveRun.mockRejectedValue(
      new Error("connect ECONNREFUSED postgres://u:pw@db.internal/app"),
    );
    const res = await get(ID);
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ error: "internal_error" });
    expect(text).not.toMatch(/postgres|ECONNREFUSED|db\.internal/);
  });

  it("returns 404 for an unknown or malformed run, never 500", async () => {
    expect((await get("22222222-2222-4222-8222-222222222222")).status).toBe(404);
    expect((await get("not-a-uuid")).status).toBe(404);
  });
});

describe("POST /api/runs/[id]/drain", () => {
  it("is 404 unless the driver is request", async () => {
    state.driver = "worker";
    expect((await post(ID)).status).toBe(404);
    expect(state.drainRun).not.toHaveBeenCalled();
  });

  it("drains a known run and returns its status", async () => {
    const res = await post(ID);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "completed" });
    expect(state.drainRun).toHaveBeenCalledWith(
      ID,
      expect.objectContaining({ signal: expect.anything() }),
    );
  });

  it("returns 404 for an unknown or malformed run", async () => {
    expect((await post("22222222-2222-4222-8222-222222222222")).status).toBe(404);
    expect((await post("nope")).status).toBe(404);
    expect(state.drainRun).not.toHaveBeenCalled();
  });

  it.each([
    ["a foreign origin", { origin: "http://evil.invalid" }],
    ["a missing origin", { origin: "" }],
  ])("refuses %s with 403 and runs nothing", async (_name, headers) => {
    const res = await post(ID, headers);
    expect(res.status).toBe(403);
    expect(state.drainRun).not.toHaveBeenCalled();
  });
});
