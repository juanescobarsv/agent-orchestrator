// @vitest-environment node
import childProcess from "node:child_process";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  runs: [] as { id: string; scenarioId: string | null }[],
  fail: false,
}));

vi.mock("@orchestrator/engine", () => ({
  listRuns: async () => {
    if (state.fail) throw new Error("connect ECONNREFUSED postgres://u:pw@db.internal/app");
    return state.runs;
  },
}));
vi.mock("@orchestrator/shared", async (orig) => ({
  ...(await orig<typeof import("@orchestrator/shared")>()),
  getEnv: () => ({ PUBLIC_DEMO: true, RATE_LIMIT_DATABASE_URL: undefined }),
}));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));

import { resetMemoryLimitForTests } from "@/server/memory-limit";
import { GET, REPLAY_MESSAGE } from "./route";

const RUN_A = "11111111-1111-4111-8111-111111111111";
const RUN_B = "22222222-2222-4222-8222-222222222222";
const call = (q: string) => GET(new Request(`https://demo.example.test/api/replay${q}`));

const spies = {
  fetch: vi.spyOn(globalThis, "fetch"),
  http: vi.spyOn(http, "request"),
  https: vi.spyOn(https, "request"),
  connect: vi.spyOn(net, "connect"),
  spawn: vi.spyOn(childProcess, "spawn"),
  exec: vi.spyOn(childProcess, "exec"),
};
const attempts = () => Object.values(spies).reduce((n, s) => n + s.mock.calls.length, 0);

beforeEach(() => {
  process.env.PUBLIC_DEMO = "1";
  state.fail = false;
  resetMemoryLimitForTests();
  state.runs = [
    { id: RUN_A, scenarioId: "market-demo" },
    { id: RUN_B, scenarioId: "vendor-demo" },
  ];
  for (const s of Object.values(spies)) s.mockClear();
});
afterEach(() => {
  delete process.env.PUBLIC_DEMO;
});

describe("GET /api/replay in demo mode", () => {
  it("redirects an exact recorded scenario to its recorded run", async () => {
    const res = await call("?scenario=market-demo");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/runs/${RUN_A}?replay=1`);
    const other = await call("?scenario=vendor-demo");
    expect(other.headers.get("location")).toBe(`/runs/${RUN_B}?replay=1`);
  });

  it("answers an unknown, near-miss or missing input with the friendly message and no run", async () => {
    for (const q of [
      "?scenario=Market-Demo",
      "?scenario=market-demo%20",
      "?scenario=nope",
      "?scenario=",
      "",
    ]) {
      const res = await call(q);
      expect(res.status, q).toBe(404);
      expect(await res.json()).toEqual({ error: "no_recording", message: REPLAY_MESSAGE });
    }
    expect(REPLAY_MESSAGE).toMatch(/replays recorded examples/);
  });

  it("answers a recorded scenario that has no seeded run with the same message", async () => {
    state.runs = [];
    expect((await call("?scenario=market-demo")).status).toBe(404);
  });

  it("makes no network call and spawns no process, for known and unknown input", async () => {
    await call("?scenario=market-demo");
    await call("?scenario=anything-else");
    expect(attempts()).toBe(0);
  });

  it("detector sanity: the spies do register an attempt", () => {
    spies.https.mockImplementationOnce(() => ({}) as never);
    https.request("https://api.anthropic.com/v1/messages");
    expect(attempts()).toBe(1);
  });

  it("answers 429 after 30 requests from one address in a minute", async () => {
    const hit = () =>
      GET(
        new Request("https://demo.example.test/api/replay?scenario=market-demo", {
          headers: { "x-real-ip": "9.9.9.9" },
        }),
      );
    vi.useFakeTimers({ now: new Date("2026-12-24T12:00:59.900Z"), toFake: ["Date"] });
    try {
      for (let i = 0; i < 30; i++) expect((await hit()).status).toBe(303);
      expect((await hit()).status).toBe(429);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaks nothing when the database fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.fail = true;
    const res = await call("?scenario=market-demo");
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ error: "internal_error" });
    expect(text).not.toMatch(/postgres|ECONNREFUSED|db\.internal/);
  });
});
