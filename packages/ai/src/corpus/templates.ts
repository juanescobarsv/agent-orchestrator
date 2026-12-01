import type { Finding } from "@orchestrator/shared";
import { generateFromSpec } from "./generate";
import { loadMarketAnalysisSpec, marketAnalysisPlan, MARKET_SCENARIOS } from "./market-analysis";
import type { Corpus } from "./types";

export const TEMPLATE_REGISTRY = {
  "market-analysis": {
    spec: loadMarketAnalysisSpec,
    plan: marketAnalysisPlan,
    scenarios: MARKET_SCENARIOS,
  },
};

export type CorpusTemplate = keyof typeof TEMPLATE_REGISTRY;

const cache = new Map<CorpusTemplate, Corpus>();

export function generateCorpus(template: CorpusTemplate): Corpus {
  const cached = cache.get(template);
  if (cached) return structuredClone(cached);
  const corpus = generateFromSpec(TEMPLATE_REGISTRY[template].spec());
  cache.set(template, corpus);
  return structuredClone(corpus);
}

export function corpusManifest(corpus: Corpus) {
  return corpus.documents.map(({ id, title, tags }) => ({ id, title, tags }));
}

export function cleanFinding(template: CorpusTemplate, scope: string[]): Finding {
  const corpus = generateCorpus(template);
  const facts = corpus.gold.facts.filter((f) => scope.includes(f.segment));
  return {
    claims: facts.map((f, i) => ({
      id: `c${i + 1}`,
      text: f.quote,
      citations: [{ documentId: f.documentId, passageId: f.passageId, quote: f.quote }],
      provenance: "agent",
    })),
    dropped: [],
  };
}
