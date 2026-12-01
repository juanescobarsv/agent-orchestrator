import {
  generateCorpus,
  TEMPLATE_REGISTRY,
  type CorpusTemplate,
  type LlmProvider,
} from "@orchestrator/ai";
import {
  planSchema,
  ROLES,
  templateSchema,
  validatePlan,
  type PlanConstraints,
} from "@orchestrator/shared";
import { z } from "zod";
import { forEachCase, runRole, taskInput, type EvalContext, type SuiteOutcome } from "../harness";

export const decompositionCase = z.strictObject({
  id: z.string(),
  template: templateSchema,
  goal: z.string().min(1),
  subtopics: z.array(z.string()).min(1),
});
type Case = z.infer<typeof decompositionCase>;

export function constraintsFor(template: CorpusTemplate): PlanConstraints {
  return {
    minTasks: 6,
    maxTasks: 20,
    roles: ROLES,
    scopeTags: [...new Set(generateCorpus(template).documents.flatMap((d) => d.tags))],
    runTokenBudget: TEMPLATE_REGISTRY[template].plan().tasks.reduce((s, t) => s + t.tokenBudget, 0),
  };
}

export function scorePlan(
  payload: unknown,
  template: CorpusTemplate,
  subtopics: readonly string[],
) {
  const plan = planSchema.safeParse(payload);
  if (!plan.success) return { valid: false, covered: 0 };
  const valid =
    plan.data.source === "model" && validatePlan(plan.data, constraintsFor(template)).length === 0;
  const scoped = plan.data.tasks.filter((t) => t.role === "researcher").flatMap((t) => t.scopeTags);
  return { valid, covered: subtopics.filter((s) => scoped.includes(s)).length };
}

export function withGoal(inner: LlmProvider, from: string, to: string): LlmProvider {
  return {
    name: inner.name,
    live: inner.live,
    complete(req, signal) {
      const [first, ...rest] = req.messages;
      if (!first?.content.includes(from))
        throw new Error("goal text not found in the lead request");
      return inner.complete(
        { ...req, messages: [{ ...first, content: first.content.replace(from, to) }, ...rest] },
        signal,
      );
    },
  };
}

export async function runDecomposition(ctx: EvalContext, cases: Case[]): Promise<SuiteOutcome> {
  const metrics = { planValidity: { k: 0, n: 0 }, subtopicCoverage: { k: 0, n: 0 } };
  const errors: string[] = [];
  await forEachCase(cases, errors, async (c) => {
    const provider = withGoal(ctx.provider, generateCorpus(c.template).goal, c.goal);
    const payload = await runRole(provider, taskInput(c.template, "lead", {}));
    const score = scorePlan(payload, c.template, c.subtopics);
    metrics.planValidity.n++;
    metrics.planValidity.k += Number(score.valid);
    metrics.subtopicCoverage.n += c.subtopics.length;
    metrics.subtopicCoverage.k += score.covered;
  });
  return { metrics, errors };
}
