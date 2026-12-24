import { describe, expect, it, vi } from "vitest";

const { LONG, tail } = vi.hoisted(() => ({
  LONG: 3000,
  tail: Array.from({ length: 12 }, (_, i) => ({
    id: `d${String(i + 10)}`,
    tags: i === 11 ? ["wide", "narrow"] : ["wide"],
    passages: Array.from({ length: 4 }, (_, j) => ({ id: `d${i + 10}.p${j}`, body: "short" })),
  })),
}));
vi.mock("../corpus", () => ({
  generateCorpus: () => ({
    documents: [
      { id: "d01", tags: ["wide"], passages: [{ id: "p-long", body: "x".repeat(LONG) }] },
      ...tail,
      { id: "d30", tags: ["other"], passages: [{ id: "q", body: "other" }] },
    ],
  }),
}));

const { namedDocuments, selectPassages, PASSAGE_CAP_CHARS, MAX_PASSAGES } =
  await import("./inputs");

const select = (objective: string, scopeTags: string[]) =>
  selectPassages("market-analysis", { objective, scopeTags });
const docs = (s: ReturnType<typeof select>) => [...new Set(s.passages.map((p) => p.documentId))];

describe("selectPassages", () => {
  it("caps tag matches at MAX_PASSAGES and names every document it cut", () => {
    const got = select("Collect findings.", ["wide"]);
    expect(got.passages).toHaveLength(MAX_PASSAGES);
    // 1 + 9 x 4 = 37 passages fit whole; d19 gets 3 of its 4.
    expect(got.omittedDocuments).toEqual(["d19", "d20", "d21"]);
  });

  it("never cuts a document the objective names, even past the first 40 passages", () => {
    const got = select("Extract evidence from d20-d21 against the checklist", ["wide"]);
    expect(got.passages.filter((p) => p.documentId === "d20")).toHaveLength(4);
    expect(got.passages.filter((p) => p.documentId === "d21")).toHaveLength(4);
    expect(got.passages).toHaveLength(MAX_PASSAGES);
    expect(got.omittedDocuments).toEqual(["d17", "d18", "d19"]);
  });

  it("sends all named documents when they alone exceed MAX_PASSAGES", () => {
    const got = select("Read d10-d21", ["wide"]);
    expect(got.passages).toHaveLength(48);
    expect(got.omittedDocuments).toEqual(["d01"]);
  });

  it("includes a named document outside the scope tags", () => {
    expect(docs(select("Check d30", ["narrow"]))).toEqual(["d21", "d30"]);
  });

  it("prefers documents that match more scope tags, in corpus order, with nothing omitted when all fit", () => {
    const got = select("Collect findings.", ["wide", "narrow"]);
    expect(docs(got)).toContain("d21");
    expect(docs(got)).toEqual([...docs(got)].sort());
    expect(select("Collect findings.", ["narrow"]).omittedDocuments).toEqual([]);
  });

  it("truncates each body to PASSAGE_CAP_CHARS and excludes passages outside the scope", () => {
    const got = select("Collect findings.", ["wide"]);
    expect(LONG).toBeGreaterThan(PASSAGE_CAP_CHARS);
    expect(got.passages[0]?.body).toHaveLength(PASSAGE_CAP_CHARS);
    expect(docs(got)).not.toContain("d30");
  });
});

describe("namedDocuments", () => {
  const ids = Array.from({ length: 40 }, (_, i) => `d${String(i + 1).padStart(2, "0")}`);
  const named = (text: string) => [...namedDocuments(text, ids)];
  it.each([
    ["pentest summaries d20-d22 and clauses d24", ["d20", "d21", "d22", "d24"]],
    ["(d01, d06)", ["d01", "d06"]],
    ["d08 to d10", ["d08", "d09", "d10"]],
    ["d03\u201305", ["d03", "d04", "d05"]],
    ["d39-d99", ["d39", "d40"]],
    ["the 2018 edition, SOC2, id20", []],
  ])("reads %s", (text, want) => {
    expect(named(text)).toEqual(want);
  });
});
