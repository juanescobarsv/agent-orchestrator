import { describe, expect, it } from "vitest";
import { taskParamsSchema } from "./task-params";

const id = "11111111-1111-4111-8111-111111111111";

describe("taskParamsSchema", () => {
  it("decodes the key", () => {
    expect(taskParamsSchema.parse({ id, key: "research%2D1" })).toEqual({ id, key: "research-1" });
  });

  it.each(["%00", "a%00b", "a\0b"])("refuses a key with a NUL character: %j", (key) => {
    expect(taskParamsSchema.safeParse({ id, key }).success).toBe(false);
  });
});
