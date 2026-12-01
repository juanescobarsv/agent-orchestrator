import { describe, expect, it } from "vitest";
import { createLogger, type LogContext } from "./log";

function capture() {
  const lines: string[] = [];
  const first = (): Record<string, unknown> => JSON.parse(lines[0] ?? "null");
  return { lines, first, logger: createLogger((l) => lines.push(l)) };
}

describe("logger", () => {
  it("writes one JSON line with runId, taskKey and attemptNo when given", () => {
    const { lines, first, logger } = capture();
    logger.info("task.claimed", { runId: "r1", taskKey: "research-1", attemptNo: 2 });
    expect(lines).toHaveLength(1);
    expect(first()).toMatchObject({
      level: "info",
      event: "task.claimed",
      runId: "r1",
      taskKey: "research-1",
      attemptNo: 2,
    });
  });

  it("omits context keys that are not given", () => {
    const { first, logger } = capture();
    logger.warn("lease.expired");
    expect(Object.keys(first()).sort()).toEqual(["event", "level", "ts"]);
  });

  it("drops anything outside the allowed context, such as a payload or prompt", () => {
    const { lines, first, logger } = capture();
    const sneaky = { runId: "r1", prompt: "prompt text", payload: { a: 1 } } as LogContext;
    logger.error("attempt.failed", sneaky);
    expect(lines[0] ?? "").not.toContain("prompt text");
    expect(first()).not.toHaveProperty("payload");
    expect(first().runId).toBe("r1");
  });
});
