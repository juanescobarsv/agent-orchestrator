import type { Finding } from "@orchestrator/shared";
import type { Corpus } from "./types";
import { generateFromSpec } from "./generate";
import { loadMarketAnalysisSpec, marketAnalysisPlan, MARKET_SCENARIOS } from "./market-analysis";
import { loadVendorAuditSpec, vendorAuditPlan, VENDOR_SCENARIOS } from "./vendor-audit";

export const TEMPLATE_REGISTRY = {
  "market-analysis": {
    spec: loadMarketAnalysisSpec,
    plan: marketAnalysisPlan,
    scenarios: MARKET_SCENARIOS,
  },
  "vendor-audit": {
    spec: loadVendorAuditSpec,
    plan: vendorAuditPlan,
    scenarios: VENDOR_SCENARIOS,
  },
};

export type CorpusTemplate = keyof typeof TEMPLATE_REGISTRY;

export const generateCorpus = (template: CorpusTemplate): Corpus =>
  generateFromSpec(TEMPLATE_REGISTRY[template].spec());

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
