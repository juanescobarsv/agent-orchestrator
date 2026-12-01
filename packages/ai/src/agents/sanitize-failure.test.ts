import { describe, expect, it, vi } from "vitest";
import type { Finding } from "@orchestrator/shared";

vi.mock("../guard", async (importOriginal) => {
  const real = await importOriginal<typeof import("../guard")>();
  return {
    ...real,
    sanitizeMarkdown: (text: string) => {
      if (text.includes("NOCONVERGE")) throw new Error("sanitizeMarkdown did not converge");
      return real.sanitizeMarkdown(text);
    },
  };
});

const { generateCorpus } = await import("../corpus");
const { createFakeProvider } = await import("../llm");
const { createExecutor } = await import("./execute");
const { TEXT_CAP_CHARS } = await import("./inputs");

const corpus = generateCorpus("market-analysis");
const fact = corpus.gold.facts[0];
const doc = corpus.documents.find((d) => d.id === fact?.documentId);

describe("sanitizer failure", () => {
  it("drops a claim whose text cannot be sanitized and caps long text", async () => {
    if (!fact || !doc) throw new Error("fixture missing");
    const cite = [{ documentId: fact.documentId, passageId: fact.passageId, quote: fact.quote }];
    const long = "word ".repeat(TEXT_CAP_CHARS);
    const provider = createFakeProvider([
      {
        text: JSON.stringify({
          claims: [
            { id: "c1", text: "NOCONVERGE", citations: cite },
            { id: "c2", text: long, citations: cite },
          ],
        }),
        usage: { inputTokens: 1, outputTokens: 1, cachedTokens: 0 },
      },
    ]);
    const out = await createExecutor({
      provider,
      models: { haiku: "haiku-test", sonnet: "sonnet-test" },
    })(
      {
        run: {
          id: "r",
          template: "market-analysis",
          corpusVersion: corpus.corpusVersion,
          scenarioId: "market-clean",
        },
        task: {
          key: "t",
          role: "researcher",
          spec: { objective: "o", scopeTags: doc?.tags ?? [] },
          tokenBudget: 10_000,
          attemptNo: 1,
        },
        deps: [],
        passages: [],
      },
      new AbortController().signal,
    );
    const payload = out.payload as Finding;
    expect(payload.dropped).toEqual([
      expect.objectContaining({ id: "c1", reason: "text failed sanitization" }),
    ]);
    expect(payload.claims.map((c) => c.id)).toEqual(["c2"]);
    expect(payload.claims[0]?.text.length).toBeLessThanOrEqual(TEXT_CAP_CHARS);
  });
});
