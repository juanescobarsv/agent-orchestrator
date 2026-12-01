import { topoOrder } from "../dag";
import type { Plan } from "../handoffs";
import type { Role } from "../status";

export type PlanConstraints = {
  minTasks: number;
  maxTasks: number;
  roles: readonly Role[];
  scopeTags: readonly string[];
  runTokenBudget: number;
};

export const PLAN_ISSUE_CODES = [
  "too_few_tasks",
  "too_many_tasks",
  "cycle",
  "duplicate_key",
  "unknown_dependency",
  "duplicate_dependency",
  "missing_plan_task",
  "extra_source",
  "role_not_allowed",
  "scope_not_allowed",
  "researcher_critic_count",
  "no_sink",
  "multiple_sinks",
  "sink_not_synthesizer",
  "budget_over_run",
] as const;
export type PlanIssueCode = (typeof PLAN_ISSUE_CODES)[number];
export type PlanIssue = { code: PlanIssueCode; message: string; taskKey?: string };

export function validatePlan(plan: Plan, constraints: PlanConstraints): PlanIssue[] {
  const { tasks } = plan;
  const issues: PlanIssue[] = [];
  const add = (code: PlanIssueCode, message: string, taskKey?: string) =>
    issues.push({ code, message, taskKey });

  if (tasks.length < constraints.minTasks)
    add("too_few_tasks", `${tasks.length} tasks, minimum ${constraints.minTasks}`);
  if (tasks.length > constraints.maxTasks)
    add("too_many_tasks", `${tasks.length} tasks, maximum ${constraints.maxTasks}`);

  const seen = new Set<string>();
  for (const t of tasks) {
    if (seen.has(t.key)) add("duplicate_key", `duplicate key ${t.key}`, t.key);
    seen.add(t.key);
  }
  for (const t of tasks) {
    if (new Set(t.dependsOn).size !== t.dependsOn.length)
      add("duplicate_dependency", `${t.key} lists a dependency twice`, t.key);
    for (const dep of t.dependsOn) {
      if (!seen.has(dep)) add("unknown_dependency", `${t.key} depends on unknown ${dep}`, t.key);
    }
  }
  const wellFormed = !issues.some(
    (i) => i.code === "duplicate_key" || i.code === "unknown_dependency",
  );
  if (wellFormed) {
    try {
      topoOrder(tasks);
    } catch {
      add("cycle", "dependency graph has a cycle");
    }
  }

  if (!tasks.some((t) => t.key === "plan" && t.role === "lead"))
    add("missing_plan_task", "no lead task with key plan");
  for (const t of tasks) {
    if (t.key !== "plan" && t.dependsOn.length === 0)
      add("extra_source", `${t.key} has no dependency`, t.key);
    if (!constraints.roles.includes(t.role))
      add("role_not_allowed", `${t.key} has role ${t.role}`, t.key);
    for (const tag of t.scopeTags) {
      if (!constraints.scopeTags.includes(tag))
        add("scope_not_allowed", `${t.key} has scope ${tag}`, t.key);
    }
    if (t.role === "researcher") {
      const critics = tasks.filter((c) => c.role === "critic" && c.dependsOn.includes(t.key));
      if (critics.length !== 1)
        add("researcher_critic_count", `${t.key} has ${critics.length} critics`, t.key);
    }
  }

  const depended = new Set(tasks.flatMap((t) => t.dependsOn));
  const sinks = tasks.filter((t) => !depended.has(t.key));
  if (sinks.length === 0) add("no_sink", "no task is last");
  if (sinks.length > 1) add("multiple_sinks", `sinks: ${sinks.map((s) => s.key).join(", ")}`);
  for (const s of sinks) {
    if (s.role !== "synthesizer") add("sink_not_synthesizer", `${s.key} is a sink`, s.key);
  }

  const total = tasks.reduce((sum, t) => sum + t.tokenBudget, 0);
  if (total > constraints.runTokenBudget)
    add("budget_over_run", `task budgets ${total} exceed run budget ${constraints.runTokenBudget}`);
  return issues;
}
