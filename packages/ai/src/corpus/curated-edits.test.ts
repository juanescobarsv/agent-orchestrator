import { findingSchema } from "@orchestrator/shared";
import { describe, expect, it } from "vitest";
import { curatedEditsFor } from "./curated-edits";

const cite = { documentId: "d1", passageId: "p1", quote: "q" };
const finding = {
  claims: [
    { id: "c1", text: "One", citations: [cite], provenance: "agent" as const },
    { id: "c2", text: "Two", citations: [cite], provenance: "agent" as const },
  ],
  dropped: [],
};

describe("curatedEditsFor", () => {
  it("offers two edits for the market-analysis research task and none elsewhere", () => {
    expect(curatedEditsFor("market-analysis", "research-1")).toHaveLength(2);
    expect(curatedEditsFor("market-analysis", "research-2")).toHaveLength(0);
    expect(curatedEditsFor("vendor-audit", "research-1")).toHaveLength(0);
  });

  it("returns payloads that stay valid and differ from the input", () => {
    for (const edit of curatedEditsFor("market-analysis", "research-1")) {
      const out = edit.apply(finding);
      expect(findingSchema.safeParse(out).success).toBe(true);
      expect(out).not.toEqual(finding);
    }
  });
});
