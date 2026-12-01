import vendorAuditJson from "../../data/vendor-audit.json";
import {
  planSchema,
  scenarioSchema,
  type Plan,
  type PlanTask,
  type Scenario,
} from "@orchestrator/shared";
import { templateSpecSchema, type TemplateSpec } from "./types";

export function loadVendorAuditSpec(): TemplateSpec {
  return templateSpecSchema.parse(vendorAuditJson);
}

const BUDGETS = {
  lead: 8_000,
  researcher: 30_000,
  critic: 12_000,
  analyst: 20_000,
  synthesizer: 40_000,
};
const ANALYSES = [
  { kind: "access-and-encryption", segments: [0, 1, 2] },
  { kind: "resilience-and-third-parties", segments: [3, 4, 5] },
];

export function vendorAuditPlan(spec: TemplateSpec = loadVendorAuditSpec()): Plan {
  const perSegment = (
    key: string,
    role: PlanTask["role"],
    objective: string,
    dependsOn: (n: number) => string[],
  ) =>
    spec.segments.map((segment, i): PlanTask => ({
      key: `${key}-${i + 1}`,
      role,
      objective: `${objective} ${segment}.`,
      scopeTags: [segment],
      dependsOn: dependsOn(i + 1),
      tokenBudget: BUDGETS[role as keyof typeof BUDGETS],
    }));
  const tasks: PlanTask[] = [
    {
      key: "plan",
      role: "lead",
      objective: spec.goal,
      scopeTags: [],
      dependsOn: [],
      tokenBudget: BUDGETS.lead,
    },
    ...perSegment("research", "researcher", "Collect cited findings on", () => ["plan"]),
    ...perSegment("critic", "critic", "Check each claim against its cited passages for", (n) => [
      `research-${n}`,
    ]),
    ...ANALYSES.map((analysis, i): PlanTask => ({
      key: `analysis-${i + 1}`,
      role: "analyst",
      objective: `Compare verified claims for ${analysis.kind}.`,
      scopeTags: analysis.segments.map((s) => spec.segments[s] as string),
      analysisKind: analysis.kind,
      dependsOn: analysis.segments.flatMap((s) => [`critic-${s + 1}`, `research-${s + 1}`]),
      tokenBudget: BUDGETS.analyst,
    })),
    {
      key: "synthesis",
      role: "synthesizer",
      objective: "Write the vendor audit report with citations and open questions.",
      scopeTags: [],
      dependsOn: [
        ...ANALYSES.map((_, i) => `analysis-${i + 1}`),
        ...spec.segments.flatMap((_, i) => [`critic-${i + 1}`, `research-${i + 1}`]),
      ],
      tokenBudget: BUDGETS.synthesizer,
    },
  ];
  return planSchema.parse({ source: "fallback", tasks });
}

export const VENDOR_SCENARIOS: Scenario[] = [
  {
    id: "vendor-demo",
    template: "vendor-audit",
    label: "Vendor audit with one injected timeout",
    runTokenBudget: 450_000,
    faults: [{ taskKey: "research-3", attemptNo: 1, code: "timeout" }],
    taskBudgetOverrides: {},
    recorded: true,
  },
  {
    id: "vendor-budget-stop",
    template: "vendor-audit",
    label: "Vendor audit stopped by a task budget",
    runTokenBudget: 450_000,
    faults: [],
    taskBudgetOverrides: { "research-2": 1_500 },
    recorded: false,
  },
].map((s) => scenarioSchema.parse(s));
