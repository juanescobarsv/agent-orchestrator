import type { PlanTask } from "@orchestrator/shared";

/**
 * Renames the model's task keys to the keys scenarios, curated edits and the UI address:
 * research-N, critic-N (N of its researcher), analysis-N and synthesis. Dependencies follow.
 */
export function canonicalizeKeys(tasks: readonly PlanTask[]): PlanTask[] {
  const names = new Map<string, string>([["plan", "plan"]]);
  const of = (role: string) => tasks.filter((t) => t.role === role);
  of("researcher").forEach((t, i) => names.set(t.key, `research-${i + 1}`));
  const byResearcher = (t: PlanTask) =>
    Math.min(...t.dependsOn.map((d) => Number(names.get(d)?.split("-")[1] ?? Infinity)));
  [...of("critic")]
    .sort((a, b) => byResearcher(a) - byResearcher(b))
    .forEach((t, i) => names.set(t.key, `critic-${i + 1}`));
  of("analyst").forEach((t, i) => names.set(t.key, `analysis-${i + 1}`));
  of("synthesizer").forEach((t) => names.set(t.key, "synthesis"));
  const rename = (key: string) => names.get(key) ?? key;
  return tasks.map((t) => ({ ...t, key: rename(t.key), dependsOn: t.dependsOn.map(rename) }));
}
