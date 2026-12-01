import { TEMPLATE_REGISTRY } from "@orchestrator/ai";
import type { Scenario } from "@orchestrator/shared";

const allScenarios = (): Scenario[] => Object.values(TEMPLATE_REGISTRY).flatMap((t) => t.scenarios);

export function availableScenarios(provider: string): Scenario[] {
  const all = allScenarios();
  return provider === "replay" ? all.filter((s) => s.recorded) : all;
}

export function scenarioOptions(provider: string): { id: string; label: string }[] {
  return availableScenarios(provider).map(({ id, label }) => ({ id, label }));
}

export function scenarioLabel(id: string | null): string | null {
  if (!id) return null;
  return allScenarios().find((s) => s.id === id)?.label ?? null;
}
