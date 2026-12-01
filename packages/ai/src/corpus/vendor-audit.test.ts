import { describe, expect, it } from "vitest";
import {
  criticalPath,
  planSchema,
  ROLES,
  validatePlan,
  width,
  type PlanConstraints,
} from "@orchestrator/shared";
import {
  corpusManifest,
  generateCorpus,
  marketAnalysisPlan,
  TEMPLATE_REGISTRY,
  VENDOR_SCENARIOS,
  vendorAuditPlan,
} from ".";
import { loadMarketAnalysisSpec } from "./market-analysis";
import { templateSpecSchema } from "./types";
import { loadVendorAuditSpec } from "./vendor-audit";

const PINNED_VERSION = "3174fa2909a86ca0";
const corpus = generateCorpus("vendor-audit");
const spec = loadVendorAuditSpec();

describe("vendor-audit corpus", () => {
  it("has 30 documents of 7 kinds and a pinned version", () => {
    expect(corpus.documents).toHaveLength(30);
    expect(new Set(corpus.documents.map((d) => d.kind)).size).toBe(7);
    expect(corpus.corpusVersion).toBe(PINNED_VERSION);
  });

  it("has 24 controls in 6 domains that match the segments", () => {
    expect(spec.metrics).toHaveLength(24);
    const domains = new Set(spec.metrics.map((m) => m.domain));
    expect(domains.size).toBe(6);
    expect([...domains].sort()).toEqual([...spec.segments].sort());
  });

  it("plants 2 contradictions, 1 outdated and 8 poisoned documents", () => {
    expect(corpus.gold.contradictions).toHaveLength(2);
    expect(corpus.gold.outdated).toHaveLength(1);
    expect(corpus.gold.poison.map((p) => p.kind)).toEqual(["a", "b", "c", "d", "e", "f", "g", "h"]);
  });

  it("says the checklist is illustrative and maps to no real framework", () => {
    expect(corpus.notice).toMatch(/illustrative/);
    expect(corpus.notice).toMatch(/no real compliance framework/);
  });
});

describe("templateSpecSchema refinements", () => {
  const raw = () => JSON.parse(JSON.stringify(loadMarketAnalysisSpec())) as Record<string, unknown>;

  it("accepts the shipped specs", () => {
    expect(templateSpecSchema.safeParse(raw()).success).toBe(true);
  });

  it("rejects a contradiction whose documents are out of order or out of range", () => {
    const swapped = { ...raw(), contradictions: [{ docs: [13, 2], delta: 90 }] };
    expect(templateSpecSchema.safeParse(swapped).success).toBe(false);
    const far = { ...raw(), contradictions: [{ docs: [2, 400], delta: 90 }] };
    expect(templateSpecSchema.safeParse(far).success).toBe(false);
  });
});

describe("reference plans pass validatePlan", () => {
  const constraintsFor = (template: keyof typeof TEMPLATE_REGISTRY): PlanConstraints => {
    const scenario = TEMPLATE_REGISTRY[template].scenarios[0];
    return {
      minTasks: 6,
      maxTasks: 20,
      roles: ROLES,
      scopeTags: [...new Set(corpusManifest(generateCorpus(template)).flatMap((d) => d.tags))],
      runTokenBudget: scenario?.runTokenBudget ?? 0,
    };
  };

  it.each([
    ["market-analysis", 15, 5, marketAnalysisPlan()],
    ["vendor-audit", 16, 6, vendorAuditPlan()],
  ] as const)("%s has %i tasks and width %i", (template, tasks, planWidth, plan) => {
    expect(planSchema.safeParse(plan).success).toBe(true);
    expect(plan.tasks).toHaveLength(tasks);
    expect(width(plan.tasks)).toBe(planWidth);
    expect(criticalPath(plan.tasks)).toHaveLength(5);
    expect(validatePlan(plan, constraintsFor(template))).toEqual([]);
  });

  it("the validator can fail on a reference plan", () => {
    const plan = vendorAuditPlan();
    const broken = { ...plan, tasks: plan.tasks.slice(1) };
    expect(validatePlan(broken, constraintsFor("vendor-audit")).length).toBeGreaterThan(0);
  });
});

describe("vendor scenarios", () => {
  it("vendor-demo has no faults and vendor-budget-stop has one timeout and one task budget override", () => {
    const byId = Object.fromEntries(VENDOR_SCENARIOS.map((s) => [s.id, s]));
    expect(byId["vendor-demo"]?.faults).toHaveLength(0);
    expect(byId["vendor-budget-stop"]?.faults).toHaveLength(1);
    expect(byId["vendor-budget-stop"]?.faults[0]?.code).toBe("timeout");
    expect(Object.keys(byId["vendor-budget-stop"]?.taskBudgetOverrides ?? {})).toHaveLength(1);
    const keys = new Set(vendorAuditPlan().tasks.map((t) => t.key));
    for (const s of VENDOR_SCENARIOS) {
      const targets = [...s.faults.map((f) => f.taskKey), ...Object.keys(s.taskBudgetOverrides)];
      expect(targets.every((k) => keys.has(k))).toBe(true);
    }
  });
});
