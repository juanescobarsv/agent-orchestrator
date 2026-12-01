import marketAnalysisJson from "../../data/market-analysis.json";
import {
  planSchema,
  scenarioSchema,
  type Plan,
  type PlanTask,
  type Scenario,
} from "@orchestrator/shared";
import { templateSpecSchema, type TemplateSpec } from "./types";

export function loadMarketAnalysisSpec(): TemplateSpec {
  return templateSpecSchema.parse(marketAnalysisJson);
}

const BUDGETS = {
  lead: 8_000,
  researcher: 30_000,
  critic: 12_000,
  analyst: 20_000,
  synthesizer: 40_000,
};
const ANALYSES = [
  { kind: "pricing-and-adoption", segments: [0, 1] },
  { kind: "competition-and-regulation", segments: [2, 3] },
  { kind: "supply-risk", segments: [4] },
];

export function marketAnalysisPlan(spec: TemplateSpec = loadMarketAnalysisSpec()): Plan {
  const tasks: PlanTask[] = [
    {
      key: "plan",
      role: "lead",
      objective: spec.goal,
      scopeTags: [],
      dependsOn: [],
      tokenBudget: BUDGETS.lead,
    },
  ];
  spec.segments.forEach((segment, i) => {
    tasks.push({
      key: `research-${i + 1}`,
      role: "researcher",
      objective: `Collect cited findings on ${segment}.`,
      scopeTags: [segment],
      dependsOn: ["plan"],
      tokenBudget: BUDGETS.researcher,
    });
  });
  spec.segments.forEach((segment, i) => {
    tasks.push({
      key: `critic-${i + 1}`,
      role: "critic",
      objective: `Check each claim on ${segment} against its cited passages.`,
      scopeTags: [segment],
      dependsOn: [`research-${i + 1}`],
      tokenBudget: BUDGETS.critic,
    });
  });
  ANALYSES.forEach((analysis, i) => {
    tasks.push({
      key: `analysis-${i + 1}`,
      role: "analyst",
      objective: `Compare verified claims for ${analysis.kind}.`,
      scopeTags: analysis.segments.map((s) => spec.segments[s] as string),
      analysisKind: analysis.kind,
      dependsOn: analysis.segments.flatMap((s) => [`critic-${s + 1}`, `research-${s + 1}`]),
      tokenBudget: BUDGETS.analyst,
    });
  });
  tasks.push({
    key: "synthesis",
    role: "synthesizer",
    objective: "Write the market report with citations and open questions.",
    scopeTags: [],
    dependsOn: [
      ...ANALYSES.map((_, i) => `analysis-${i + 1}`),
      ...spec.segments.flatMap((_, i) => [`critic-${i + 1}`, `research-${i + 1}`]),
    ],
    tokenBudget: BUDGETS.synthesizer,
  });
  return planSchema.parse({ source: "fallback", tasks });
}

export const MARKET_SCENARIOS: Scenario[] = [
  {
    id: "market-demo",
    template: "market-analysis",
    label: "Market analysis with one injected timeout",
    runTokenBudget: 400_000,
    faults: [{ taskKey: "research-2", attemptNo: 1, code: "timeout" }],
    taskBudgetOverrides: {},
    recorded: true,
  },
  {
    id: "market-clean",
    template: "market-analysis",
    label: "Market analysis without faults",
    runTokenBudget: 400_000,
    faults: [],
    taskBudgetOverrides: {},
    recorded: false,
  },
].map((s) => scenarioSchema.parse(s));
