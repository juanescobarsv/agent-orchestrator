// @vitest-environment node
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scrubErrors } from "./safe-route";

vi.mock("@orchestrator/engine", () => ({}));
vi.mock("@orchestrator/shared", async (orig) => ({
  ...(await orig<typeof import("@orchestrator/shared")>()),
  getEnv: () => ({
    PUBLIC_DEMO: process.env.PUBLIC_DEMO === "1",
    RATE_LIMIT_DATABASE_URL: undefined,
  }),
}));

import { demoRateLimit } from "./demo-limit";
import { clientKey, resetMemoryLimitForTests } from "./memory-limit";

const req = (ip: string) =>
  new Request("https://x.test/api/replay", { headers: { "x-real-ip": ip } });

beforeEach(() => {
  process.env.PUBLIC_DEMO = "1";
  resetMemoryLimitForTests();
  // The window is a clock minute: start just before one ends, and only the test moves the clock.
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:59.900Z"), toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.PUBLIC_DEMO;
  vi.restoreAllMocks();
});

describe("demoRateLimit (memory counter)", () => {
  it("allows the limit, then answers 429 rate_limited with retry-after, per ip and bucket", async () => {
    for (let i = 0; i < 3; i++) expect(await demoRateLimit(req("1.1.1.1"), "t", 3)).toBeNull();
    const denied = await demoRateLimit(req("1.1.1.1"), "t", 3);
    expect(denied?.status).toBe(429);
    expect(await denied?.json()).toEqual({ error: "rate_limited" });
    expect(denied?.headers.get("retry-after")).toBe("60");
    expect(await demoRateLimit(req("2.2.2.2"), "t", 3)).toBeNull();
    expect(await demoRateLimit(req("1.1.1.1"), "other", 3)).toBeNull();
    vi.setSystemTime(new Date("2026-12-24T12:01:00Z"));
    expect(await demoRateLimit(req("1.1.1.1"), "t", 3)).toBeNull();
  });

  it("does nothing when the mode is off", async () => {
    delete process.env.PUBLIC_DEMO;
    for (let i = 0; i < 10; i++) expect(await demoRateLimit(req("1.1.1.1"), "t", 1)).toBeNull();
  });
});

describe("clientKey", () => {
  const key = (ip: string, secret = "s1") => clientKey(new Headers({ "x-real-ip": ip }), secret);

  it("is a keyed hash: the same address under another secret gives another key", () => {
    expect(key("203.0.113.7")).toMatch(/^[0-9a-f]{32}$/);
    expect(key("203.0.113.7")).toBe(
      clientKey(new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }), "s1"),
    );
    expect(key("203.0.113.7", "s2")).not.toBe(key("203.0.113.7"));
    const plain = createHash("sha256").update("203.0.113.7").digest("hex").slice(0, 32);
    expect(key("203.0.113.7")).not.toBe(plain);
  });

  it("groups IPv6 by /64 and keeps IPv4 addresses apart", () => {
    expect(key("2001:db8:1:2::1")).toBe(key("2001:0db8:1:2:ffff:1:2:3"));
    expect(key("2001:db8:1:2::1")).not.toBe(key("2001:db8:1:3::1"));
    expect(key("2001:db8::1")).toBe(key("2001:db8:0:0:9::"));
    expect(key("::ffff:203.0.113.7")).toBe(key("203.0.113.7"));
    expect(key("203.0.113.7")).not.toBe(key("203.0.113.8"));
  });
});

describe("scrubErrors", () => {
  it("returns a fixed 500 body that carries nothing from the error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const secret = "postgres://user:pw@db.internal:5432/app DATABASE_URL";
    const res = await scrubErrors(async () => {
      throw new Error(secret);
    })();
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: "internal_error" });
    expect(text).not.toMatch(/postgres|DATABASE_URL|db\.internal/);
  });

  it("passes a normal response through", async () => {
    const res = await scrubErrors(async () => new Response("ok", { status: 201 }))();
    expect(res.status).toBe(201);
  });
});
