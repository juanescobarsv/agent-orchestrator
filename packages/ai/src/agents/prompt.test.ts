import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ROLES } from "@orchestrator/shared";
import { PROMPT_VERSIONS, systemPrompt } from "./prompt";

const SNAPSHOT: Record<string, string> = {
  "lead@t14-v1": "0baa27fbf9259b74",
  "researcher@t10-v1": "cee77e44c6524d91",
  "critic@t10-v1": "ee384e11afe49715",
  "analyst@t14-v1": "9d78fd8180dea1c7",
  "synthesizer@t14-v1": "82f23d8c7bb2fc3b",
};

const hash = (role: (typeof ROLES)[number]) =>
  createHash("sha256").update(systemPrompt(role, "canary-fixed")).digest("hex").slice(0, 16);

describe("prompt versions", () => {
  it("has a version for every role", () => {
    expect(Object.keys(PROMPT_VERSIONS).sort()).toEqual([...ROLES].sort());
  });

  it.each(ROLES)("pins the %s prompt to its version", (role) => {
    expect({ [`${role}@${PROMPT_VERSIONS[role]}`]: hash(role) }).toEqual({
      [`${role}@${PROMPT_VERSIONS[role]}`]: SNAPSHOT[`${role}@${PROMPT_VERSIONS[role]}`],
    });
  });
});
