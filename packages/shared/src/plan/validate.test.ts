import { describe, expect, it } from "vitest";
import type { Plan, PlanTask } from "../handoffs";
import { validatePlan, type PlanConstraints, type PlanIssueCode } from "./validate";

const task = (
  key: string,
  role: PlanTask["role"],
  dependsOn: string[],
  tokenBudget = 1000,
): PlanTask => ({
  key,
  role,
  objective: key,
  scopeTags: key === "plan" || role === "synthesizer" ? [] : ["s1"],
  dependsOn,
  tokenBudget,
});

const baseTasks = (): PlanTask[] => [
  task("plan", "lead", []),
  task("r1", "researcher", ["plan"]),
  task("r2", "researcher", ["plan"]),
  task("c1", "critic", ["r1"]),
  task("c2", "critic", ["r2"]),
  task("syn", "synthesizer", ["c1", "c2"]),
];

const constraints: PlanConstraints = {
  minTasks: 6,
  maxTasks: 20,
  roles: ["lead", "researcher", "critic", "synthesizer"],
  scopeTags: ["s1", "s2"],
  runTokenBudget: 10_000,
};

const plan = (tasks: PlanTask[]): Plan => ({ source: "model", tasks });
const patch = (key: string, change: Partial<PlanTask>) =>
  plan(baseTasks().map((t) => (t.key === key ? { ...t, ...change } : t)));
const codesOf = (p: Plan, override: Partial<PlanConstraints> = {}) =>
  validatePlan(p, { ...constraints, ...override }).map((i) => i.code);

const cases: [PlanIssueCode, Plan, Partial<PlanConstraints>?][] = [
  ["too_few_tasks", plan(baseTasks()), { minTasks: 7 }],
  ["too_many_tasks", plan(baseTasks()), { maxTasks: 5 }],
  ["cycle", patch("r1", { dependsOn: ["c1"] })],
  ["duplicate_key", plan([...baseTasks(), task("r1", "researcher", ["plan"])])],
  ["unknown_dependency", patch("r1", { dependsOn: ["plan", "ghost"] })],
  ["duplicate_dependency", patch("r1", { dependsOn: ["plan", "plan"] })],
  ["missing_plan_task", patch("plan", { key: "root" })],
  ["extra_source", patch("r2", { dependsOn: [] })],
  ["role_not_allowed", patch("syn", { role: "analyst" })],
  ["scope_not_allowed", patch("r1", { scopeTags: ["s9"] })],
  ["researcher_critic_count", patch("c2", { dependsOn: ["r1"] })],
  ["no_sink", patch("plan", { dependsOn: ["syn"] })],
  ["multiple_sinks", patch("syn", { dependsOn: ["c1"] })],
  ["sink_not_synthesizer", patch("syn", { role: "critic" })],
  ["budget_over_run", patch("r1", { tokenBudget: 20_000 })],
];

describe("validatePlan", () => {
  it("returns no issue for the base plan", () => {
    expect(codesOf(plan(baseTasks()))).toEqual([]);
  });

  it.each(cases)("reports %s for a single mutation", (code, mutated, override) => {
    expect(codesOf(mutated, override)).toContain(code);
  });

  it("isolated mutations report only their own rule", () => {
    expect(codesOf(plan(baseTasks()), { minTasks: 7 })).toEqual(["too_few_tasks"]);
    expect(codesOf(patch("r1", { scopeTags: ["s9"] }))).toEqual(["scope_not_allowed"]);
    expect(codesOf(patch("r1", { tokenBudget: 20_000 }))).toEqual(["budget_over_run"]);
  });

  it("names the offending task", () => {
    const issues = validatePlan(patch("r1", { scopeTags: ["s9"] }), constraints);
    expect(issues[0]?.taskKey).toBe("r1");
  });
});
