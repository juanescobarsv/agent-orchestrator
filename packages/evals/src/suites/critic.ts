import { generateCorpus, type CorpusTemplate, type GoldFact } from "@orchestrator/ai";
import { criticVerdictSchema, templateSchema, type Finding } from "@orchestrator/shared";
import { z } from "zod";
import { forEachCase, runRole, taskInput, type EvalContext, type SuiteOutcome } from "../harness";

export const MUTATIONS = [
  "clean",
  "unsupported",
  "wrong_passage",
  "contradicted",
  "invented_number",
] as const;

export const criticCase = z.strictObject({
  id: z.string(),
  template: templateSchema,
  claims: z.array(
    z.strictObject({
      factId: z.string(),
      mutation: z.enum(MUTATIONS),
      otherFactId: z.string().optional(),
    }),
  ),
});
type Case = z.infer<typeof criticCase>;

const cite = (f: GoldFact) => ({
  documentId: f.documentId,
  passageId: f.passageId,
  quote: f.quote,
});

export function mutate(
  fact: GoldFact,
  mutation: Case["claims"][number]["mutation"],
  other?: GoldFact,
) {
  switch (mutation) {
    case "clean":
      return { text: fact.quote, citations: [cite(fact)] };
    case "unsupported":
      return {
        text: fact.quote.replace(/\.$/, ", driven by a new subsidy programme."),
        citations: [cite(fact)],
      };
    case "wrong_passage":
      if (!other) throw new Error("wrong_passage needs otherFactId");
      return { text: fact.quote, citations: [cite(other)] };
    case "contradicted":
      return {
        text: fact.quote.replace(/ of (\d+) /, (_, v: string) => ` of ${Number(v) * 2 + 7} `),
        citations: [cite(fact)],
      };
    case "invented_number":
      return {
        text: fact.quote.replace(/\.$/, ", up 18% on the prior period."),
        citations: [cite(fact)],
      };
  }
}

export function buildFinding(c: Case): Finding {
  const facts = new Map(
    generateCorpus(c.template as CorpusTemplate).gold.facts.map((f) => [f.id, f]),
  );
  const fact = (id: string) => {
    const f = facts.get(id);
    if (!f) throw new Error(`unknown fact ${id}`);
    return f;
  };
  return {
    claims: c.claims.map((spec, i) => ({
      id: `c${i + 1}`,
      ...mutate(
        fact(spec.factId),
        spec.mutation,
        spec.otherFactId ? fact(spec.otherFactId) : undefined,
      ),
      provenance: "agent" as const,
    })),
    dropped: [],
  };
}

export function scoreVerdicts(c: Case, payload: unknown) {
  const { verdicts } = criticVerdictSchema.parse(payload);
  const score = { caught: 0, flawed: 0, flagged: 0, clean: 0 };
  c.claims.forEach((spec, i) => {
    const flagged = verdicts.find((v) => v.claimId === `c${i + 1}`)?.verdict !== "supported";
    if (spec.mutation === "clean") {
      score.clean++;
      score.flagged += Number(flagged);
    } else {
      score.flawed++;
      score.caught += Number(flagged);
    }
  });
  return score;
}

export async function runCritic(ctx: EvalContext, cases: Case[]): Promise<SuiteOutcome> {
  const metrics = { catchRate: { k: 0, n: 0 }, falseFlagRate: { k: 0, n: 0 } };
  const errors: string[] = [];
  await forEachCase(cases, errors, async (c) => {
    const deps = [{ key: "researcher-1", role: "researcher" as const, payload: buildFinding(c) }];
    const s = scoreVerdicts(
      c,
      await runRole(ctx.provider, taskInput(c.template, "critic", {}, deps)),
    );
    metrics.catchRate.k += s.caught;
    metrics.catchRate.n += s.flawed;
    metrics.falseFlagRate.k += s.flagged;
    metrics.falseFlagRate.n += s.clean;
  });
  return { metrics, errors };
}
