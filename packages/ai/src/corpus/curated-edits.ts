import type { Finding, Template } from "@orchestrator/shared";

export type CuratedEdit = {
  id: string;
  label: string;
  apply: (finding: Finding) => Finding;
};

const MARKET_RESEARCH_EDITS: CuratedEdit[] = [
  {
    id: "qualify-first-claim",
    label: "Qualify the first claim as a preliminary estimate",
    apply: (finding) => ({
      ...finding,
      claims: finding.claims.map((c, i) =>
        i === 0 ? { ...c, text: `Preliminary estimate: ${c.text}` } : c,
      ),
    }),
  },
  {
    id: "drop-last-claim",
    label: "Remove the last claim",
    apply: (finding) => ({ ...finding, claims: finding.claims.slice(0, -1) }),
  },
];

export function curatedEditsFor(template: Template, taskKey: string): CuratedEdit[] {
  return template === "market-analysis" && taskKey === "research-1" ? MARKET_RESEARCH_EDITS : [];
}
