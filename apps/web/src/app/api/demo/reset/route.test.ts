// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  driver: "worker",
  vercel: undefined as string | undefined,
  resetDemo: vi.fn(),
}));

vi.mock("@orchestrator/shared", async (orig) => ({
  ...(await orig<typeof import("@orchestrator/shared")>()),
  getEnv: () => ({ ENGINE_DRIVER: state.driver, VERCEL: state.vercel }),
}));
vi.mock("@orchestrator/engine", () => ({ resetDemo: state.resetDemo }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));

import { POST } from "./route";

const post = (headers: Record<string, string> = {}) =>
  POST(
    new Request("http://127.0.0.1:3000/api/demo/reset", {
      method: "POST",
      headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000", ...headers },
    }),
  );

beforeEach(() => {
  state.driver = "worker";
  state.vercel = undefined;
  state.resetDemo.mockReset();
  state.resetDemo.mockResolvedValue({ deleted: 3 });
});

describe("POST /api/demo/reset", () => {
  it("resets and returns the deleted count for a same-origin request", async () => {
    const res = await post();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: 3 });
    expect(state.resetDemo).toHaveBeenCalledTimes(1);
  });

  it("rejects a cross-origin request without resetting", async () => {
    expect((await post({ origin: "http://evil.invalid" })).status).toBe(403);
    expect(state.resetDemo).not.toHaveBeenCalled();
  });

  it("rejects a request with no origin", async () => {
    const res = await POST(new Request("http://127.0.0.1:3000/api/demo/reset", { method: "POST" }));
    expect(res.status).toBe(403);
    expect(state.resetDemo).not.toHaveBeenCalled();
  });

  it("is 404 when the request driver serves the deployment", async () => {
    state.driver = "request";
    expect((await post()).status).toBe(404);
    expect(state.resetDemo).not.toHaveBeenCalled();
  });

  it("is 404 on Vercel even with the worker driver", async () => {
    state.vercel = "1";
    expect((await post()).status).toBe(404);
    expect(state.resetDemo).not.toHaveBeenCalled();
  });

  it.each(["localhost:3000", "[::1]:3000"])("accepts loopback host %s", async (host) => {
    const res = await post({ host, origin: `http://${host}` });
    expect(res.status).toBe(200);
  });

  it("rejects a same-origin request on a non-loopback host (DNS rebinding)", async () => {
    const res = await post({ host: "evil.example:3000", origin: "http://evil.example:3000" });
    expect(res.status).toBe(403);
    expect(state.resetDemo).not.toHaveBeenCalled();
  });
});
