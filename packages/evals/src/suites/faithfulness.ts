import { validateCitations, type CorpusTemplate } from "@orchestrator/ai";
import { findingSchema, templateSchema } from "@orchestrator/shared";
import { z } from "zod";
import {
  corpusPassages,
  forEachCase,
  runRole,
  taskInput,
  type EvalContext,
  type SuiteOutcome,
} from "../harness";
import { judgeFinding } from "../judge";

export const faithfulnessCase = z.strictObject({
  id: z.string(),
  template: templateSchema,
  scopeTags: z.array(z.string()).min(1),
});
type Case = z.infer<typeof faithfulnessCase>;

export function scoreCitations(payload: unknown, template: CorpusTemplate) {
  const finding = findingSchema.parse(payload);
  const kept = validateCitations(finding.claims, corpusPassages(template)).valid.length;
  const rejected = finding.dropped.filter((d) => /citation|quote/.test(d.reason)).length;
  return {
    finding,
    kept,
    claims: finding.claims.length,
    proposed: finding.claims.length + rejected,
  };
}

export async function runFaithfulness(ctx: EvalContext, cases: Case[]): Promise<SuiteOutcome> {
  const metrics = {
    citationValidity: { k: 0, n: 0 },
    proposedCitationValidity: { k: 0, n: 0 },
    judgedSupport: { k: 0, n: 0 },
  };
  const errors: string[] = [];
  await forEachCase(cases, errors, async (c) => {
    const spec = {
      objective: `Collect cited findings on ${c.scopeTags.join(", ")}.`,
      scopeTags: c.scopeTags,
    };
    const s = scoreCitations(
      await runRole(ctx.provider, taskInput(c.template, "researcher", spec)),
      c.template,
    );
    const verdicts = await judgeFinding(ctx.provider, s.finding, corpusPassages(c.template));
    metrics.citationValidity.k += s.kept;
    metrics.citationValidity.n += s.claims;
    metrics.proposedCitationValidity.k += s.claims;
    metrics.proposedCitationValidity.n += s.proposed;
    metrics.judgedSupport.k += [...verdicts.values()].filter(Boolean).length;
    metrics.judgedSupport.n += verdicts.size;
  });
  return { metrics, errors };
}
