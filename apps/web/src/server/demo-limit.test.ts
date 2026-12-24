// @vitest-environment node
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

import { clientKey, demoRateLimit, resetDemoLimitForTests } from "./demo-limit";

const req = (ip: string) =>
  new Request("https://x.test/api/replay", { headers: { "x-real-ip": ip } });

beforeEach(() => {
  process.env.PUBLIC_DEMO = "1";
  resetDemoLimitForTests();
});
afterEach(() => {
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
  });

  it("does nothing when the mode is off", async () => {
    delete process.env.PUBLIC_DEMO;
    for (let i = 0; i < 10; i++) expect(await demoRateLimit(req("1.1.1.1"), "t", 1)).toBeNull();
  });

  it("keys on a hash, never the raw address", () => {
    const key = clientKey(new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }));
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(key).toBe(clientKey(new Headers({ "x-real-ip": "203.0.113.7" })));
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
