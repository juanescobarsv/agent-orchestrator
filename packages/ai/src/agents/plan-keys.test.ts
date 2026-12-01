import { describe, expect, it } from "vitest";
import { validatePlan, type PlanTask } from "@orchestrator/shared";
import { marketAnalysisPlan } from "../corpus";
import { canonicalizeKeys } from "./plan-keys";

const model: PlanTask[] = [
  { key: "plan", role: "lead", objective: "o", scopeTags: [], dependsOn: [], tokenBudget: 100 },
  {
    key: "res_b",
    role: "researcher",
    objective: "o",
    scopeTags: ["x"],
    dependsOn: ["plan"],
    tokenBudget: 100,
  },
  {
    key: "res_a",
    role: "researcher",
    objective: "o",
    scopeTags: ["x"],
    dependsOn: ["plan"],
    tokenBudget: 100,
  },
  {
    key: "crit_a",
    role: "critic",
    objective: "o",
    scopeTags: ["x"],
    dependsOn: ["res_a"],
    tokenBudget: 100,
  },
  {
    key: "crit_b",
    role: "critic",
    objective: "o",
    scopeTags: ["x"],
    dependsOn: ["res_b"],
    tokenBudget: 100,
  },
  {
    key: "cmp",
    role: "analyst",
    objective: "o",
    scopeTags: ["x"],
    dependsOn: ["crit_a", "res_a"],
    tokenBudget: 100,
  },
  {
    key: "final",
    role: "synthesizer",
    objective: "o",
    scopeTags: [],
    dependsOn: ["cmp", "crit_a", "crit_b", "res_a", "res_b"],
    tokenBudget: 100,
  },
];

describe("canonicalizeKeys", () => {
  it("renames by role and pairs each critic with its researcher", () => {
    const out = canonicalizeKeys(model);
    const byKey = Object.fromEntries(out.map((t) => [t.key, t.dependsOn]));
    expect(out.map((t) => t.key)).toEqual([
      "plan",
      "research-1",
      "research-2",
      "critic-2",
      "critic-1",
      "analysis-1",
      "synthesis",
    ]);
    expect(byKey["critic-2"]).toEqual(["research-2"]);
    expect(byKey["critic-1"]).toEqual(["research-1"]);
    expect(byKey["analysis-1"]).toEqual(["critic-2", "research-2"]);
    expect(byKey["synthesis"]).toContain("analysis-1");
  });

  it("leaves a plan that already uses canonical keys unchanged", () => {
    const reference = marketAnalysisPlan().tasks;
    expect(canonicalizeKeys(reference)).toEqual(reference);
  });

  it("keeps a valid plan valid", () => {
    const constraints = {
      minTasks: 6,
      maxTasks: 20,
      roles: ["lead", "researcher", "critic", "analyst", "synthesizer"] as const,
      scopeTags: ["x"],
      runTokenBudget: 10_000,
    };
    const plan = (tasks: PlanTask[]) => ({ source: "model" as const, tasks });
    expect(validatePlan(plan(model), constraints)).toEqual([]);
    expect(validatePlan(plan(canonicalizeKeys(model)), constraints)).toEqual([]);
  });
});
