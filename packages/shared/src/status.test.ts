import { describe, expect, it } from "vitest";
import { isTerminal, runStatus } from "./status";

describe("run status", () => {
  it("marks only succeeded and failed as terminal", () => {
    const terminal = runStatus.options.filter(isTerminal);
    expect(terminal).toEqual(["succeeded", "failed"]);
  });
  it("rejects unknown values", () => {
    expect(runStatus.safeParse("done").success).toBe(false);
  });
});
