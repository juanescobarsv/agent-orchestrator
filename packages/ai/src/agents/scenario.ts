import { ExecutorError, type Scenario, type TaskExecutor } from "@orchestrator/shared";
import { TEMPLATE_REGISTRY } from "../corpus";

export const allScenarios = (): Scenario[] =>
  Object.values(TEMPLATE_REGISTRY).flatMap((t) => t.scenarios);

/**
 * Applies a scenario to every task of its runs: a fault fails the matching attempt before any
 * model call, and a budget override replaces the task's token budget for that attempt.
 */
export function withScenarios(
  inner: TaskExecutor,
  scenarios: readonly Scenario[] = allScenarios(),
): TaskExecutor {
  return (input, signal) => {
    const scenario = scenarios.find((s) => s.id === input.run.scenarioId);
    if (!scenario) return inner(input, signal);
    const fault = scenario.faults.find(
      (f) => f.taskKey === input.task.key && f.attemptNo === input.task.attemptNo,
    );
    if (fault) {
      return Promise.reject(
        new ExecutorError(fault.code, null, `injected fault: ${fault.code}`, true),
      );
    }
    const budget = scenario.taskBudgetOverrides[input.task.key];
    if (budget === undefined) return inner(input, signal);
    return inner({ ...input, task: { ...input.task, tokenBudget: budget } }, signal);
  };
}
