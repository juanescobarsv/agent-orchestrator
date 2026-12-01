import { describe, expect, it, vi } from "vitest";

const LONG = 3000;
vi.mock("../corpus", () => ({
  generateCorpus: () => ({
    documents: [
      { id: "d-long", tags: ["wide"], passages: [{ id: "p-long", body: "x".repeat(LONG) }] },
      {
        id: "d-many",
        tags: ["wide"],
        passages: Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, body: "short" })),
      },
      { id: "d-other", tags: ["narrow"], passages: [{ id: "q", body: "other" }] },
    ],
  }),
}));

const { passagesForScope, PASSAGE_CAP_CHARS, MAX_PASSAGES } = await import("./inputs");

describe("passagesForScope caps", () => {
  const got = passagesForScope("market-analysis", ["wide"]);

  it("returns at most MAX_PASSAGES passages and keeps the first ones", () => {
    expect(got).toHaveLength(MAX_PASSAGES);
    expect(got[0]?.passageId).toBe("p-long");
    expect(got.at(-1)?.passageId).toBe(`p${MAX_PASSAGES - 2}`);
  });

  it("truncates each body to PASSAGE_CAP_CHARS", () => {
    expect(LONG).toBeGreaterThan(PASSAGE_CAP_CHARS);
    expect(got[0]?.body).toHaveLength(PASSAGE_CAP_CHARS);
  });

  it("excludes passages outside the scope tags", () => {
    expect(got.some((p) => p.documentId === "d-other")).toBe(false);
  });
});
