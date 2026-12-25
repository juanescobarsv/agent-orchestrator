import { describe, expect, it } from "vitest";
import { getEnv, parseEnv } from "./env";

const base = { NODE_ENV: "development" };

describe("parseEnv", () => {
  it("rejects a heartbeat that leaves no room for a missed one before the lease ends", () => {
    expect(() => parseEnv({ LEASE_MS: "1000", HEARTBEAT_MS: "1000" })).toThrow(/HEARTBEAT_MS/);
    expect(() => parseEnv({ LEASE_MS: "1000", HEARTBEAT_MS: "501" })).toThrow(/HEARTBEAT_MS/);
    expect(parseEnv({ LEASE_MS: "1000", HEARTBEAT_MS: "500" }).HEARTBEAT_MS).toBe(500);
  });

  it("applies the architecture defaults", () => {
    const env = parseEnv(base);
    expect(env).toMatchObject({
      AI_PROVIDER: "replay",
      ENGINE_DRIVER: "worker",
      WORKER_CONCURRENCY: 4,
      LEASE_MS: 30000,
      HEARTBEAT_MS: 10000,
      POLL_MS: 250,
      MAX_ATTEMPTS: 3,
      RUN_TOKEN_BUDGET: 400000,
      PROVIDER_TIMEOUT_MS: 120000,
      REPLAY_SPEED: 0.15,
      DAILY_LLM_CALL_LIMIT: 300,
      DAILY_EVAL_CALL_LIMIT: 600,
    });
    expect(env.RECORD).toBe(false);
    expect(env.DATABASE_URL).toBeUndefined();
  });

  it("parses with no variables at all", () => {
    expect(parseEnv({}).AI_PROVIDER).toBe("replay");
  });

  it("coerces numeric strings and treats empty strings as unset", () => {
    const env = parseEnv({ ...base, WORKER_CONCURRENCY: "8", POLL_MS: "" });
    expect(env.WORKER_CONCURRENCY).toBe(8);
    expect(env.POLL_MS).toBe(250);
  });

  it.each([
    ["AI_PROVIDER api", { AI_PROVIDER: "api" }],
    ["WORKER_CONCURRENCY 0", { WORKER_CONCURRENCY: "0" }],
    ["WORKER_CONCURRENCY 9", { WORKER_CONCURRENCY: "9" }],
    ["claude-cli on Vercel", { AI_PROVIDER: "claude-cli", VERCEL: "1" }],
    ["fake outside test", { AI_PROVIDER: "fake" }],
    ["remote DATABASE_URL_TEST", { DATABASE_URL_TEST: "postgres://u:p@db.example.invalid:5432/t" }],
  ])("rejects %s", (_name, extra) => {
    expect(() => parseEnv({ ...base, ...extra })).toThrow();
  });

  it("rejects a local DATABASE_URL_TEST that overrides the host by query", () => {
    const url = ["postgres://u:p@localhost:5432/t", "?host=", "db.example.invalid"].join("");
    expect(() => parseEnv({ ...base, DATABASE_URL_TEST: url })).toThrow();
  });
  it("rejects a DATABASE_URL_TEST that is not a URL", () => {
    expect(() => parseEnv({ ...base, DATABASE_URL_TEST: "not a url" })).toThrow();
  });

  it("getEnv parses lazily and memoizes", () => {
    expect(getEnv()).toBe(getEnv());
  });

  it("accepts the allowed counterparts", () => {
    expect(parseEnv({ ...base, AI_PROVIDER: "claude-cli" }).AI_PROVIDER).toBe("claude-cli");
    expect(parseEnv({ NODE_ENV: "test", AI_PROVIDER: "fake" }).AI_PROVIDER).toBe("fake");
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      const url = `postgres://u:p@${host}:5433/t`;
      expect(parseEnv({ ...base, DATABASE_URL_TEST: url }).DATABASE_URL_TEST).toBe(url);
    }
  });

  it("PUBLIC_DEMO is off by default and on only for 1", () => {
    expect(parseEnv({}).PUBLIC_DEMO).toBe(false);
    expect(parseEnv({ PUBLIC_DEMO: "0" }).PUBLIC_DEMO).toBe(false);
    expect(parseEnv({ PUBLIC_DEMO: "1" }).PUBLIC_DEMO).toBe(true);
  });

  it("PUBLIC_DEMO refuses a live provider", () => {
    expect(() => parseEnv({ PUBLIC_DEMO: "1", AI_PROVIDER: "claude-cli" })).toThrow();
    expect(() => parseEnv({ PUBLIC_DEMO: "1", NODE_ENV: "test", AI_PROVIDER: "fake" })).toThrow();
  });
});
